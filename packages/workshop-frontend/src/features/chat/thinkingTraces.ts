// Whether a chat shows the model's thinking text: the user's own Show/Hide thinking choice in this
// browser when they have made one, else the deployment's default (ServerConfig.showThinkingByDefault,
// set in /admin), else shown, as before either existed.

const SHOW_THINKING_TRACES_KEY = "showThinkingTraces";

/** The user's own choice in this browser, or null when they have made none. */
export function getStoredShowThinkingTraces(): boolean | null {
  try {
    // Clean up the key this setting replaced.
    window.localStorage.removeItem("expandReasoningByDefault");
    const stored = window.localStorage.getItem(SHOW_THINKING_TRACES_KEY);
    return stored === "true" ? true : stored === "false" ? false : null;
  } catch {
    return null;
  }
}

/** Remembers the user's own choice in this browser. */
export function persistShowThinkingTraces(show: boolean): void {
  try {
    window.localStorage.setItem(SHOW_THINKING_TRACES_KEY, show ? "true" : "false");
  } catch {
    // private mode / sandboxed iframes
  }
}

/**
 * Whether thinking shows, given the user's choice (null when none) and the deployment's default
 * (undefined until the server config loads, or where none is provided).
 */
export function resolveShowThinkingTraces(choice: boolean | null, deploymentDefault: boolean | undefined): boolean {
  return choice ?? deploymentDefault ?? true;
}
