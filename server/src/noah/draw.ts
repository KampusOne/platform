import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { database, firstRow } from "../lib/database";
import { phraseSignal } from "../lib/feed-moderation";
import { keepPicture } from "./news-picture";
import { text, tool, type Tool } from "./tools";

/** A picture that Noah drew. It is shown under his answer, on the dashboard and in Slack. */
export type Drawn = { url: string; words: string };
export const PAINTER = "@cf/black-forest-labs/flux-1-schnell";
/** One picture costs as much of the free daily allowance as a short answer of Kira. */
const DAILY = 12, NAME = "noah-drawing.jpg";
/** The words he may not draw, whoever asks. People who exist and brands are kept out by his instructions. */
const unfit = /\b(?:nudes?|naked|nudity|topless|lingerie|bikini|erotic|porn\w*|sex(?:y|ual\w*)?|breasts?|genitals?|gore|gory|bloody|blood|beheaded|corpses?|dead bod(?:y|ies)|suicid\w*|self.?harm|hanging (?:man|woman|person)|swastika|terrorists?)\b/i;

const bytesOf = (picture: string) => { const raw = atob(picture.replace(/^data:[^,]*,/, "")), bytes = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i); return bytes; };
const kindOf = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : null;

/** Give the painter concrete direction for the requested medium, rather
 * than adding the same generic poster treatment to every scene. */
export function artDirection(scene:string){
  const brief=scene.replace(/\s+/g," ").trim();
  const illustration=/\b(?:illustrat\w*|paint\w*|gouache|watercolou?r|cartoon|sketch|ink|pencil|collage|printmaking)\b/i.test(brief);
  const abstract=/\b(?:abstract|pattern|texture|gradient|geometric)\b/i.test(brief);
  const banner=/\b(?:poster|flyer|banner|cover|header)\b/i.test(brief);
  const human=/\b(?:students?|people|woman|man|friends?|classmates?|tutors?|riders?|vendors?)\b/i.test(brief);
  const style=illustration?"Editorial illustration, expressive silhouettes, tactile edges, varied line weight, foreground and background connected by light."
    :abstract?"Vary the scale and rhythm. Keep the palette disciplined and the surface texture subtle."
    :"Candid editorial photography. A clear focal point, believable perspective and light falling naturally across materials.";
  return [brief,style,
    human?"Distinct adult faces, natural hands and relaxed gestures. Capture a specific moment in the activity.":"",
    banner?"Leave one calm area for the editor to add the headline. Keep faces inside the crop.":"",
    "No text, no letters, no logo."].filter(Boolean).join(" ");
}

export const drawTools: Tool[] = [
  tool("draw_picture", "Draw a new picture and show it in this chat, in about five seconds. Use it when he asks you to draw, generate, make or design an image, picture, illustration, background or flyer art. Describe the scene in English. Choose one moment, one viewpoint and details specific to the actual subject. For Nigerian campus scenes use local architecture and ordinary student life. Vary the composition. Respect the requested medium. The painter cannot write, so leave words, logos and numbers out and tell him so when he wanted some. Never a person who exists, a brand, a logo or a known character, nothing sexual, no blood.", { scene: text("The whole scene in one to four sentences"), title: text("Two to eight words that say what it shows") }, ["scene", "title"],
    z.object({ scene: z.string().trim().min(8).max(1500), title: z.string().trim().min(2).max(140) }), async (turn, value) => {
      const { env, staff } = turn;
      if (unfit.test(value.scene + " " + value.title) || phraseSignal(value.scene)) return { error: "That is nothing you draw. Say so in one friendly sentence and offer another scene." };
      if (typeof env.AI?.run !== "function" || !env.MEDIA_BUCKET) return { error: "The picture model is not set up here." };
      const drawn = firstRow(await database(env).execute<{ n: number }>(sql`select count(*)::int n from public.media_objects where owner_user_id=${staff.id}::uuid and original_name=${NAME} and created_at>now()-interval '24 hours'`))?.n ?? 0;
      if (drawn >= DAILY) return { error: `You drew ${DAILY} pictures in the last 24 hours, and that is the most for one day: every picture uses the free AI allowance that Kira's students need too.` };
      let bytes: Uint8Array;
      try {
        const made = await env.AI.run(PAINTER, { prompt: artDirection(value.scene), steps: 4 }, { signal: AbortSignal.timeout(30_000) }) as { image?: unknown } | undefined;
        if (typeof made?.image !== "string" || made.image.length < 2000) throw new Error("EMPTY");
        bytes = bytesOf(made.image);
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 160) : "unknown";
        console.warn(JSON.stringify({ level: "warn", event: "noah.drawing_failed", reason }));
        return { error: /4006|neurons|daily free/i.test(reason) ? "The free AI allowance of today is used up, so you cannot draw now. It comes back bit by bit during the day." : /nsfw|3030/i.test(reason) ? "The picture model refused this scene. Offer to draw it in another way." : "The picture model did not answer. He can ask again in a minute." };
      }
      const kind = kindOf(bytes); if (!kind) return { error: "The picture model sent something that is no picture. He can ask again in a minute." };
      const url = await keepPicture(env, staff.id, bytes, kind, NAME); turn.pictures.push({ url, words: value.title });
      return { drawn: value.title, next: "It is shown under your answer. Say in one short sentence what it shows, without a link and without describing how you made it." };
    }),
];
