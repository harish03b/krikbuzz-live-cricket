// Matches root profanity/slurs including common spelling variants (e.g. fucker, fuckeer, idiot/idiont)
const OBVIOUS_ABUSE_REGEX =
  /(f+u+c+k|s+h+i+t|b+i+t+c+h|a+s+s+h+o+l+e|b+a+s+t+a+r+d|d+i+c+k|s+l+u+t|w+h+o+r+e|c+u+n+t|i+d+i+o+n?t|m+o+r+o+n|k+i+l+l\s+y+o+u+r+s+e+l+f|\bkys\b|madarchod|behenchod|bhenchod|chutiya|bhosdike|harami|gaandu)/i;

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  if (OBVIOUS_ABUSE_REGEX.test(text)) {
    return { allowed: false, reason: "Abusive or profane language detected" };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your-gemini-api-key-here") {
    console.warn("⚠️ GEMINI_API_KEY not configured — using local moderation only.");
    return { allowed: true };
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `You are a live cricket fan chat moderator. Allow normal sports banter, excitement, and mild frustration about players/umpires. Block hate speech, slurs, insults, harassment, threats, spam, or profanity in any language (including misspelled profanity or Hinglish).\nRespond ONLY with JSON: {"allowed": boolean, "reason": string}.\nMessage: ${JSON.stringify(text)}`,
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

    if (!res.ok) {
      const errText = await res.text();
      console.error(`❌ Gemini moderation HTTP ${res.status}:`, errText.slice(0, 200));
      return { allowed: true };
    }

    const data: any = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) return { allowed: true };

    const parsed = JSON.parse(raw);
    return {
      allowed: Boolean(parsed.allowed),
      reason: parsed.reason || "Blocked by AI moderation",
    };
  } catch (err) {
    console.error("❌ Gemini moderation error:", err);
    return { allowed: true };
  }
}
