export const DEFAULT_PORT = 41783;

const FAILURES = {
  401: "Skriuw refused the token. Copy it again from Settings, Agents into the extension options.",
  403: "Skriuw refused this browser.",
  404: "The web clipper is off. Turn it on in Skriuw under Settings, Agents.",
  413: "The page is too large. Select part of it and clip the selection.",
};

const UNREACHABLE =
  "Skriuw is not reachable. Open the desktop app and turn on the web clipper under Settings, Agents.";

/**
 * Sends one clip to the desktop app on this computer.
 *
 * @param {{ port?: number, token?: string }} settings
 * @param {{ url: string, title: string, markdown: string, tags: string[] }} clip
 */
export async function sendClip(settings, clip) {
  if (!settings.token) {
    return { ok: false, message: "Paste the clipper token into the extension options first." };
  }
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${settings.port || DEFAULT_PORT}/clip`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${settings.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(clip),
    });
  } catch {
    return { ok: false, message: UNREACHABLE };
  }
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer || answer.error) {
    return {
      ok: false,
      message: answer?.error ?? FAILURES[response.status] ?? `Skriuw answered ${response.status}.`,
    };
  }
  const linked = answer.linkedImages > 0 ? ` ${answer.linkedImages} pictures stayed as links.` : "";
  return { ok: true, message: `Saved "${answer.title}".${linked}` };
}
