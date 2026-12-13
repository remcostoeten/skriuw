/**
 * @name linkProvider
 * @description Connects the provider behind a one-time link token to the
 * account that just signed in with its password.
 *
 * @example
 * const linked = await linkProvider("https://cloud.example", bearer, linkToken);
 */
export async function linkProvider(
  baseUrl: string,
  bearer: string,
  linkToken: string,
): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/v1/auth/link`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ linkToken }),
    });
    return response.ok;
  } catch (error) {
    console.error("provider link failed", error);
    return false;
  }
}
