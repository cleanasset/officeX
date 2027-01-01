import { openStudio, type FilmBuilder } from "./engine";
import { modulesFilm } from "./modules/scene";
import { rentRollFilm } from "./rent-roll/scene";
import { visitorFilm } from "./visitors/scene";

/** Runs inside the browser opened by scripts/render-films.mjs: shoots a film and hands over every frame. */

const FILMS: Record<string, FilmBuilder> = { "rent-roll": rentRollFilm, visitors: visitorFilm, operate: modulesFilm };

export interface Job {
  film: string;
  /** "open" is the film itself, "loop" the seamless background after it. */
  part: "open" | "loop";
  /** Composition in page pixels, and how many video pixels each of them gets. */
  width: number;
  height: number;
  safe?: number;
  ratio: number;
  fps: number;
  samples: number;
  /** Shoot single moments instead of a video. */
  stills?: number[];
  name: string;
}

const save = async (name: string, body: Blob) => {
  const answer = await fetch(`/save/${name}`, { method: "PUT", body });
  if (!answer.ok) throw new Error(`Could not save ${name}`);
};

async function run(job: Job) {
  const canvas = document.querySelector("canvas")!;
  const studio = await openStudio(canvas, FILMS[job.film], { width: job.width, height: job.height, safe: job.safe }, job.ratio);
  const { film } = studio;
  const still = () => new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  const shutter = 0.5 / job.fps;

  if (job.stills) {
    for (const t of job.stills) {
      studio.shoot(t, { samples: 24, shutter });
      await save(`${job.name}-${t}.png`, await still());
    }
    return { size: [canvas.width, canvas.height] };
  }

  const loop = film.loop ?? 0;
  const seconds = job.part === "loop" ? loop : film.duration;
  const frames = Math.round(seconds * job.fps);
  let sent: Promise<unknown> = Promise.resolve();
  for (let i = 0; i < frames; i++) {
    const at = i / job.fps;
    if (job.part === "loop") {
      // The first moments dissolve out of what follows the end, so the last frame meets the first
      const dissolve = 1.5;
      const amount = at < dissolve ? 1 - at / dissolve : 0;
      studio.shoot(film.duration + at, { samples: job.samples, shutter, seed: i % 97, blend: amount > 0 ? { t: film.duration + loop + at, amount } : undefined });
    } else studio.shoot(at, { samples: job.samples, shutter, seed: i % 97 });
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / job.fps) });
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    await frame.copyTo(pixels, { format: "RGBA" } as VideoFrameCopyToOptions);
    frame.close();
    await sent;
    sent = save(`${job.name}.frame`, new Blob([pixels]));
    if (job.part === "open" && (i === 0 || i === frames - 1)) await save(`${job.name.replace(/-(wide|small)$/, `-${i === 0 ? "first" : "last"}-$1`)}.png`, await still());
    (window as unknown as { progress: number }).progress = (i + 1) / frames;
  }
  await sent;
  return { size: [canvas.width, canvas.height], frames, copyAt: film.copyAt };
}

Object.assign(window, { run, progress: 0 });
