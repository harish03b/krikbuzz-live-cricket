import dotenv from "dotenv";
dotenv.config({ path: "../../.env" });

const k = process.env.GEMINI_API_KEY;
console.log("Key loaded:", k ? `${k.slice(0, 6)}... (len ${k.length})` : "MISSING");

const res = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(k || "")}`,
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: "Say hi in 3 words." }] }] }),
  }
);
console.log("HTTP status:", res.status);
console.log("Response:", (await res.text()).slice(0, 300));
