// The HubSpot gatekeeper: HubSpot's remote MCP server (https://mcp.hubspot.com/) as a named
// connector, so connecting it is one click and a HubSpot sign-in, with no endpoint to type.
//
// It is the generic MCP connector's machinery (`@gadgets/mcp-shared`) pointed at one fixed
// endpoint, with two differences:
//
// - HubSpot offers no dynamic client registration, so every account signs in with the client the
//   deployment created in HubSpot and lists in `MCP_OAUTH_CLIENTS` (see mcp-shared's
//   `preregistered-clients.ts`). Each user still signs in as themselves and acts with their own
//   HubSpot permissions; no connection is shared.
// - It is view-only. A grant always names HubSpot's read-only tools (`read-only.ts`), so writes are
//   never callable through it, not even with approval.
import { RpcStub, RpcTarget, WorkerEntrypoint } from "cloudflare:workers";
import { validateRpc, skipRpcValidation } from "capnweb-validate";
import { createLogger } from "@gadgets/observability/logger";
import {
  stripTrailingSlashes,
  workerVersionTag,
  type AvatarImage,
  type Gatekeeper,
  type GatekeeperConnectCallback,
  type GatekeeperConnectOptions,
  type GatekeeperUser,
  type GatekeeperUserVerifier,
  type GatekeeperVendor as GatekeeperVendorIface,
  type ResourceConfiguratorFrame,
  type ResourceDescription,
  type SupportedResource,
  type VendorDescription,
} from "@gadgets/workshop-shared/gatekeeper";
import type { ToolCatalog } from "@gadgets/mcp-shared/client";
import { hostOf } from "@gadgets/mcp-shared/util";
import type { McpLog, McpLogFields } from "@gadgets/mcp-shared/log";
import { generateSessionTypes, sessionTypeName } from "@gadgets/mcp-shared/schema-to-ts";
import { McpAccountBase, type ConnectedServer, type ConnectOutcome }
  from "@gadgets/mcp-shared/account";
import { generateNonce } from "@gadgets/mcp-shared/connect-nonce";
import { fetchToolSummaries, type ConnectionAccount } from "@gadgets/mcp-shared/connection";
import { McpSessionBase } from "@gadgets/mcp-shared/session";
import { McpFacetBase } from "@gadgets/mcp-shared/facet";
import {
  endpointOfResourceUrl,
  endpointTag,
  parseToolScope,
  requireCompleteCatalogForToolSelection,
  sameEndpoint,
  type ToolScope,
} from "@gadgets/mcp-shared/scope";
import {
  connectHandoffPageHtml,
  htmlResponse,
  INVALID_LINK_HTML,
} from "@gadgets/mcp-shared/html";
import { handleMcpHttpRequest } from "@gadgets/mcp-shared/http";
import {
  McpGatekeeperUserBase,
  mcpGatekeeperUserContext,
  type McpGatekeeperUserProps,
} from "@gadgets/mcp-shared/user";
import type { ServerTrust } from "@gadgets/mcp-shared/tools";
import type { ConfiguratorUIOption } from "@gadgets/configurator-ui";
import { MCP_BASE_TYPES } from "@gadgets/mcp-shared/base-types";
import { assertOwnServerSubresources, serverSubresourceId } from "./server-subresources.js";
import { HUBSPOT_ENDPOINT, HUBSPOT_RESOURCE } from "./resources.js";
import { readOnlyScopeTools, TRUST } from "./read-only.js";
import {
  identityTypesComment, parseUserDetails, USER_DETAILS_ARGS, USER_DETAILS_TOOL, type HubSpotIdentity,
} from "./identity.js";

// How long a looked-up identity is reused, and how long describe() waits to look one up.
const IDENTITY_TTL_MS = 24 * 60 * 60 * 1000;
const IDENTITY_LOOKUP_MS = 5_000;

/** A looked-up identity, with when and for which connection (see McpAccountBase) it was read. */
type StoredIdentity = { identity: HubSpotIdentity; at: number; generation: number };
import HUBSPOT_LOGO_SVG from "./hubspot-logo.svg";
import HUBSPOT_CONFIGURATOR_HTML from "./generated/server-configurator-ui.txt";
import type { HubSpotConfiguratorRpc } from "./configurator/server-configurator-types";

const VENDOR_ID = "hubspot";
const SERVER_ID = "hubspot";
const SERVER_NAME = "HubSpot";

const logger = createLogger<McpLogFields>({ component: "gatekeeper.hubspot", vendorId: VENDOR_ID });

const HUBSPOT_AVATAR: AvatarImage = { url: `data:image/svg+xml,${encodeURIComponent(HUBSPOT_LOGO_SVG)}` };

// The server every account connects to. The deployment chose it, so the account records that, and
// the server's own reported name never replaces "HubSpot" in approval prompts.
const HUBSPOT_SERVER: ConnectedServer = {
  endpoint: HUBSPOT_ENDPOINT,
  serverId: SERVER_ID,
  serverName: SERVER_NAME,
  provenance: "deployment",
  auth: "oauth",
};

function getBaseUrl(env: Env): string {
  return stripTrailingSlashes(env.BASE_URL ?? "http://localhost:8787/gatekeeper/hubspot");
}

// ---------------------------------------------------------------------------
// HTTP handler: the connect link and the OAuth callback. There is no form: the link goes straight
// to HubSpot's sign-in.

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handleMcpHttpRequest(req, {
      baseUrl: getBaseUrl(env),
      accountForId: id => ctx.exports.McpAccount.get(ctx.exports.McpAccount.idFromString(id)),
      log: logger,
      connect: async (request, account, initiationNonce) => {
        if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405 });
        // A reconnect already knows its endpoint; a first connect is told it.
        const target = await account.hasEndpoint() ? null : HUBSPOT_SERVER;
        let outcome: ConnectOutcome;
        try {
          outcome = await account.beginConnect(initiationNonce, target);
        } catch (err) {
          logger.warn("connect failed", { event: "connect.failed", error: err });
          return htmlResponse(
            `<p>Couldn't start the HubSpot sign-in: ${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`,
            502);
        }
        if (outcome.kind === "invalid") return htmlResponse(INVALID_LINK_HTML, 400);
        if (outcome.kind === "redirect") return Response.redirect(outcome.url, 302);
        return htmlResponse(connectHandoffPageHtml(outcome.handoff));
      },
    });
  },
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
}

// ---------------------------------------------------------------------------
// Vendor

@validateRpc()
export class GatekeeperVendor extends WorkerEntrypoint<Env> implements GatekeeperVendorIface {
  async describe(): Promise<VendorDescription> {
    return {
      displayName: "HubSpot",
      url: "https://www.hubspot.com",
      logo: HUBSPOT_AVATAR,
      color: "#ff7a59",
      tagline: "Read your HubSpot CRM, view-only",
      description:
        "Sign in with your own HubSpot account to let agents search and read your HubSpot data, " +
        "with your HubSpot permissions. RadiOS connects HubSpot view-only: nothing can be created, " +
        "changed or deleted in HubSpot through it.",
    };
  }

  async versionTag(): Promise<string | undefined> {
    return workerVersionTag(this.env);
  }

  async connectAccount(
    callback: Fetcher<GatekeeperConnectCallback>,
    _options?: GatekeeperConnectOptions,
  ): Promise<{ url: string }> {
    const accountId = this.ctx.exports.McpAccount.newUniqueId();
    const initiationNonce = generateNonce();
    await this.ctx.exports.McpAccount.get(accountId).setCallback(callback, initiationNonce);
    return { url: `${getBaseUrl(this.env)}/${accountId.toString()}/${initiationNonce}` };
  }

  async getSupportedResources(): Promise<SupportedResource[]> {
    return [HUBSPOT_RESOURCE];
  }

  async getTypeScriptTypes(): Promise<string> {
    return MCP_BASE_TYPES;
  }
}

// ---------------------------------------------------------------------------
// Account DO: owns every credential for one user's HubSpot connection.

/** One user's HubSpot connection. Nothing outside this object ever sees a credential. */
export class McpAccount extends McpAccountBase<Env> {
  protected baseUrl(): string {
    return getBaseUrl(this.env);
  }

  protected log(): McpLog {
    return logger;
  }

  protected mintAccount(): Fetcher<GatekeeperUser> {
    const props: McpGatekeeperUserProps = { accountObjectId: this.ctx.id.toString() };
    return this.ctx.exports.GatekeeperUserImpl({ props });
  }

  /** Whether this account already knows its endpoint, as a reconnect does. */
  async hasEndpoint(): Promise<boolean> {
    return this.hasConnectedServer();
  }

  // McpAccountBase's count of connections made, so an identity read before a reconnect (perhaps as
  // someone else) is not reused after it.
  #generation(): number {
    return this.ctx.storage.kv.get<number>("connectionGeneration") ?? 0;
  }

  /** Who this connection is signed in as, while a lookup of it is fresh; null otherwise. */
  async getIdentity(): Promise<HubSpotIdentity | null> {
    const stored = this.ctx.storage.kv.get<StoredIdentity>("hubspotIdentity");
    if (!stored || stored.generation !== this.#generation() || Date.now() - stored.at > IDENTITY_TTL_MS) {
      return null;
    }
    return stored.identity;
  }

  /** Remembers who this connection is signed in as (see getIdentity). */
  async setIdentity(identity: HubSpotIdentity): Promise<void> {
    this.ctx.storage.kv.put<StoredIdentity>("hubspotIdentity", {
      identity, at: Date.now(), generation: this.#generation(),
    });
  }
}

// ---------------------------------------------------------------------------
// Account-facing interface

@validateRpc()
export class GatekeeperUserImpl
  extends McpGatekeeperUserBase<Env>
  implements GatekeeperUser {

  #account(): DurableObjectStub<McpAccount> {
    return this.ctx.exports.McpAccount.get(
      this.ctx.exports.McpAccount.idFromString(this.ctx.props.accountObjectId));
  }

  protected [mcpGatekeeperUserContext]() {
    return { account: this.#account(), avatar: HUBSPOT_AVATAR, baseUrl: getBaseUrl(this.env) };
  }

  async getSupportedResources(): Promise<SupportedResource[]> {
    return [HUBSPOT_RESOURCE];
  }

  async getGatekeeperClassFor(url: string): Promise<{
    class: DurableObjectClass<Gatekeeper<unknown>>;
    resource: SupportedResource;
  }> {
    const server = await this.#account().getServer();
    const requested = new URL(url, server.endpoint);
    if (!sameEndpoint(requested.toString(), server.endpoint)) {
      throw new Error(`This connection is for HubSpot, not ${endpointOfResourceUrl(requested)}.`);
    }
    const asked = parseToolScope(requested);
    if (asked.serverId !== undefined) {
      throw new Error(`"${url}" names a server behind a portal, which a HubSpot connection is not.`);
    }

    // View-only: the grant names HubSpot's read-only tools as they are now, whatever was asked.
    const { tools, truncated } = await fetchToolSummaries(this.env, this.#account(), server.endpoint);
    requireCompleteCatalogForToolSelection(truncated);
    const scope: ToolScope = { tools: readOnlyScopeTools(tools, asked.tools) };

    const props: HubSpotGatekeeperImplProps = {
      accountObjectId: this.ctx.props.accountObjectId,
      endpoint: server.endpoint,
      scope,
    };
    return { class: this.ctx.exports.McpGatekeeperImpl({ props }), resource: HUBSPOT_RESOURCE };
  }

  async startResourceConfigurator(_resourceUrlPattern: string): Promise<ResourceConfiguratorFrame> {
    return {
      iframeHtml: HUBSPOT_CONFIGURATOR_HTML,
      ui: new RpcStub(new HubSpotConfiguratorUI(this.env, this.#account())),
    };
  }

  @skipRpcValidation()
  async getVerifier(): Promise<Fetcher<GatekeeperUserVerifier>> {
    return this.ctx.exports.McpVerifier({});
  }
}

// ---------------------------------------------------------------------------
// Verifier

// Required by the `GatekeeperUser` contract but never interrogated, since `addObserver` and
// `verifyObserverAccess` refuse everyone. Carries no props for the same reason.
@validateRpc()
export class McpVerifier extends WorkerEntrypoint<Env> implements GatekeeperUserVerifier {
  verify(): void {}
}

// ---------------------------------------------------------------------------
// Resource configurator

@validateRpc()
class HubSpotConfiguratorUI extends RpcTarget implements HubSpotConfiguratorRpc {
  #env: Env;
  #account: DurableObjectStub<McpAccount>;
  #toolsPromise: Promise<ToolCatalog> | undefined;

  constructor(env: Env, account: DurableObjectStub<McpAccount>) {
    super();
    this.#env = env;
    this.#account = account;
  }

  async getEndpoint(): Promise<string> {
    return (await this.#account.getServer()).endpoint;
  }

  #tools(): Promise<ToolCatalog> {
    this.#toolsPromise ??= (async () => {
      const server = await this.#account.getServer();
      return await fetchToolSummaries(this.#env, this.#account, server.endpoint);
    })();
    return this.#toolsPromise;
  }

  async listToolOptions(): Promise<ConfiguratorUIOption[]> {
    const { tools, truncated } = await this.#tools();
    requireCompleteCatalogForToolSelection(truncated);
    const readOnly = new Set(readOnlyScopeTools(tools, undefined));
    return tools
      .filter(tool => readOnly.has(tool.name))
      .map(tool => ({
        value: tool.name,
        title: tool.title ?? tool.name,
        subtitle: tool.description?.split(/\r?\n/)[0],
        meta: "read-only",
      }));
  }
}

// ---------------------------------------------------------------------------
// Gatekeeper facet

// Props identifying the HubSpot tools a gatekeeper facet governs. `scope.tools` is always set.
type HubSpotGatekeeperImplProps = {
  accountObjectId: string;
  endpoint: string;
  scope: ToolScope;
};

export class McpGatekeeperImpl
  extends McpFacetBase<Env, HubSpotGatekeeperImplProps, McpSessionImpl> {

  protected get log() {
    return logger.with({ serverHost: hostOf(this.ctx.props.endpoint) });
  }

  /**
   * Namespaces this binding's action-kind tags. HubSpot bindings hold no write tools, so nothing is
   * ever queued under it, but the facet contract asks for one.
   */
  protected get actionScopeTag(): string {
    return `hubspot:${endpointTag(this.ctx.props.endpoint)}`;
  }

  protected account(): ConnectionAccount {
    return this.#hubspotAccount();
  }

  #hubspotAccount(): DurableObjectStub<McpAccount> {
    return this.ctx.exports.McpAccount.get(
      this.ctx.exports.McpAccount.idFromString(this.ctx.props.accountObjectId));
  }

  // Who the connection is signed in as: the account's fresh lookup, else HubSpot's get_user_details,
  // given IDENTITY_LOOKUP_MS. Null when that fails, so describe() tells the agent to look it up.
  async #identity(): Promise<HubSpotIdentity | null> {
    const account = this.#hubspotAccount();
    try {
      const known = await account.getIdentity();
      if (known) return known;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const lookup = this.call(client => client.callTool(USER_DETAILS_TOOL, USER_DETAILS_ARGS));
      const result = await Promise.race([
        lookup,
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), IDENTITY_LOOKUP_MS); }),
      ]).finally(() => { if (timer !== null) clearTimeout(timer); });
      const identity = result && parseUserDetails(result);
      if (identity) await account.setIdentity(identity);
      return identity;
    } catch (err) {
      this.log.warn("could not read the signed-in HubSpot user", {
        event: "hubspot.identity.failed", error: err,
      });
      return null;
    }
  }

  protected get trust(): ServerTrust {
    return TRUST;
  }

  protected get sessionClass() {
    return McpSessionImpl;
  }

  protected get observerName(): string {
    return "HubSpot";
  }

  get serverName(): string {
    return SERVER_NAME;
  }

  /** Every read through this binding reports `server/hubspot`. */
  get observationSubresources(): string[] {
    return [serverSubresourceId(SERVER_ID)];
  }

  /**
   * Private-only, as for the generic MCP connector: being able to sign in to HubSpot is no evidence
   * of being allowed to see what the owner read with their own HubSpot permissions.
   */
  async verifyObserverAccess(
    _observers: { id: string; verifier: Fetcher<GatekeeperUserVerifier> }[],
    subresources: string[],
  ): Promise<{ allowedObserverIds: string[] }> {
    assertOwnServerSubresources(subresources, SERVER_ID);
    return { allowedObserverIds: [] };
  }

  async getHistoricalSubresources(): Promise<string[]> {
    return [serverSubresourceId(SERVER_ID)];
  }

  async describe(): Promise<ResourceDescription> {
    const tools = await this.tools();
    const plural = tools.length === 1 ? "" : "s";
    return {
      url: this.resourceUrl,
      title: SERVER_NAME,
      snippet: `${tools.length} read-only HubSpot tool${plural}, called as the user who connected. ` +
        "Nothing in HubSpot can be created, changed or deleted through this connection.",
      suggestedBindingName: "HUBSPOT",
      tsType: sessionTypeName(SERVER_ID, this.resourceUrl),
    };
  }

  /**
   * The binding's types, led by who the connection is signed in as: the types are what the agent
   * reads when it describes the binding (the description's snippet is not shown to it).
   */
  async getTypeScriptTypes(): Promise<string> {
    const [tools, identity] = await Promise.all([this.tools(), this.#identity()]);
    return identityTypesComment(identity) + "\n" + generateSessionTypes({
      baseTypes: MCP_BASE_TYPES,
      serverId: SERVER_ID,
      serverName: SERVER_NAME,
      endpoint: this.ctx.props.endpoint,
      discriminator: this.resourceUrl,
      trust: TRUST,
      tools,
    });
  }
}

// ---------------------------------------------------------------------------
// Session: the capability handed to the Gadget

@validateRpc()
class McpSessionImpl extends McpSessionBase {}
