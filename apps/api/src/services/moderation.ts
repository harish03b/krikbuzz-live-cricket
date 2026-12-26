// Fast deterministic pre-filter + Gemini LLM moderation for nuanced/Hinglish abuse
const OBVIOUS_ABUSE_REGEX =
  /\b(fuck|fucking|shit|bitch|asshole|bastard|dickhead|slut|whore|cunt|kill yourself|kys|madarchod|behenchod|bhenchod|chutiya|bhosdike|harami|gaandu)\b/i;

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  // 1. Instant local block for explicit slurs/profanity (0ms)
  if (OBVIOUS_ABUSE_REGEX.test(text)) {
    return { allowed: false, reason: "Abusive or profane language detected" };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your-gemini-api-key-here") {
    return { allowed: true };
  }

  // 2. Gemini 2.5 Flash-Lite moderation for subtle harassment, threats, or hate speech
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(3000),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `You are a live cricket fan chat moderator. Allow normal sports banter, excitement, and mild frustration about players/umpires. Block hate speech, slurs, harassment, threats, spam, or explicit profanity in any language (including Hinglish).\nRespond ONLY with JSON: {"allowed": boolean, "reason": string}.\nMessage: ${JSON.stringify(text)}`,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      }
    );

    if (!res.ok) return { allowed: true };
    const data: any = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) return { allowed: true };

    const parsed = JSON.parse(raw);
    return {
      allowed: Boolean(parsed.allowed),
      reason: parsed.reason || "Blocked by AI moderation",
    };
  } catch {
    // Fail open on transient LLM network timeout so live chat doesn't stall
    return { allowed: true };
  }
}
