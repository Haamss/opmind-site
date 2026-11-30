import Anthropic from "@anthropic-ai/sdk";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

if (!process.env.ANTHROPIC_API_KEY) {
  console.warn(
    "[coach-insights] ANTHROPIC_API_KEY missing in .env.local — insights endpoint will return 500 until the key is set."
  );
}

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

// Le tableau de bord envoie un résumé de quelques centaines d'octets.
const MAX_BODY_BYTES = 4096;

function count(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

export async function POST(request: NextRequest) {
  // Réservé aux comptes connectés : la route consomme la clé Anthropic.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "api_error" }, { status: 500 });
  }
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll() {
        // Le refresh des cookies est fait par proxy.ts.
      },
    },
  });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "too_large" }, { status: 413 });
    }
    const body = JSON.parse(raw) as Record<string, unknown>;

    // Seuls des nombres et des tags courts entrent dans la consigne.
    const sessions = count(body.sessions);
    if (!sessions || sessions < 1) {
      return NextResponse.json(
        { error: "insufficient_data" },
        { status: 400 }
      );
    }
    const period =
      typeof body.period === "string" && /^[a-z0-9]{1,10}$/i.test(body.period)
        ? body.period
        : "non précisée";
    const totalShots = count(body.totalShots) ?? 0;
    const hfMoyen = count(body.hfMoyen);
    const t = (body.types ?? {}) as Record<string, unknown>;
    const real = count(t.real);
    const dry = count(t.dry);
    const types =
      real !== null || dry !== null
        ? `tir réel ${real ?? 0}, tir à sec ${dry ?? 0}`
        : null;
    const topTags = Array.isArray(body.topTags)
      ? body.topTags
          .filter((s): s is string => typeof s === "string")
          .slice(0, 5)
          .map((s) => s.replace(/[\r\n]+/g, " ").trim().slice(0, 30))
          .filter(Boolean)
          .join(", ")
      : "";

    const prompt = `Tu es un coach de tir sportif IPSC expert. Analyse ces données d'entraînement et génère 3 insights concis et actionnables en français.

Données du tireur (période : ${period}) :
- Nombre de sessions : ${sessions}
- Coups totaux : ${totalShots}
- Hit Factor moyen : ${hfMoyen || "non disponible"}
- Types de séances : ${types || "non spécifié"}
- Tags fréquents : ${topTags || "aucun"}

Règles :
- Sois direct et précis comme un coach militaire, pas un motivateur
- Chaque insight doit identifier un pattern spécifique et proposer un drill concret
- Utilise le vocabulaire IPSC (hit factor, A-zone, splits, draw, transition)
- Jamais de bullet points dans les textes

Réponds UNIQUEMENT en JSON valide sans markdown :
{ "insights": [{ "title": string, "pattern": string, "recommendation": string }] }`;

    const message = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 1000,
      messages: [{ role: "user", content: prompt }],
    });

    const text =
      message.content[0].type === "text" ? message.content[0].text : "";
    const parsed = JSON.parse(text);

    return NextResponse.json(parsed);
  } catch (error) {
    console.error("Coach insights error:", error);
    return NextResponse.json({ error: "api_error" }, { status: 500 });
  }
}
