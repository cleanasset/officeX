/**
 * Shoots the hero films and writes the videos and pictures the pages use.
 *
 *   node scripts/render-films.mjs                 all films, all sizes
 *   node scripts/render-films.mjs rent-roll       one film
 *   node scripts/render-films.mjs rent-roll --still 0.9,7.7 [--small]   quick looks, into the temp folder
 *   node scripts/render-films.mjs --shoot         film only, make no videos yet
 *   node scripts/render-films.mjs --encode        make the videos again from the last shoot (after changing ENCODE)
 *
 * Needs Google Chrome and ffmpeg (on the PATH, in FFMPEG, or from Python's imageio-ffmpeg).
 * Uses the fast graphics card when there is one. Output: public/images/film.
 * Scenes live in films/; bake their light first with scripts/bake-film-light.ts after moving anything.
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import sharp from "sharp";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const stills = args.includes("--still") ? args[args.indexOf("--still") + 1].split(",").map(Number) : undefined;
const wanted = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--still");
const only = args.includes("--small") ? "small" : args.includes("--wide") ? "wide" : null;
const samples = args.includes("--draft") ? 4 : 14;

// Compositions in page pixels. Wide ones are cropped from the sides, small ones to `safe`.
const side = {
  wide: { width: 2560, height: 800, ratio: 1.25 },
  small: { width: 578, height: 330, safe: 390, ratio: 2.2182 },
};
const FILMS = {
  "rent-roll": side,
  visitors: side,
  operate: { wide: { width: 1640, height: 820, ratio: 1.4634 }, small: { width: 600, height: 960, ratio: 2.24 } },
};
/** VP9 for nearly every browser, H.264 for the rest. Lower crf is better; the loop sits dimmed behind text and can take more. */
const ENCODE = {
  webm: (loop) => ["-c:v", "libvpx-vp9", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-tile-columns", "3", "-threads", "6", "-crf", loop ? "42" : "34", "-b:v", "0", "-pix_fmt", "yuv420p"],
  mp4: (loop) => ["-c:v", "libx264", "-preset", "slow", "-crf", loop ? "26" : "21", "-pix_fmt", "yuv420p", "-profile:v", "high", "-movflags", "+faststart"],
};
const COLOUR = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];

const out = stills ? mkdtempSync(join(tmpdir(), "film-stills-")) : join(root, "public/images/film");
mkdirSync(out, { recursive: true });
const masters = join(tmpdir(), "officex-film-masters");
mkdirSync(masters, { recursive: true });

const fromPython = () => spawnSync("python", ["-c", "import imageio_ffmpeg as f; print(f.get_ffmpeg_exe())"], { encoding: "utf8" }).stdout?.trim();
const works = (path) => path && spawnSync(path, ["-version"]).status === 0;
const ffmpeg = [() => process.env.FFMPEG, () => "ffmpeg", fromPython].map((find) => find()).find(works);
if (!ffmpeg && !stills) throw new Error("ffmpeg was not found");

/** Starts ffmpeg politely, so the computer stays usable. */
function run(options) {
  const child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...options], { stdio: ["pipe", "ignore", "inherit"] });
  setPriority(child.pid, 10);
  const done = new Promise((resolve, reject) => child.on("close", (code) => (code ? reject(new Error(`ffmpeg stopped with ${code}`)) : resolve())));
  return { child, done };
}

/** H.264 first, as it is quick; then VP9, four at a time. */
async function encode(names) {
  const make = async (name, kind) => {
    const file = join(out, `${name}.${kind}`);
    const draft = join(masters, `${name}.${kind}`);
    await run(["-i", join(masters, `${name}.mkv`), "-an", ...ENCODE[kind](name.includes("-loop-")), ...COLOUR, "-g", "240", draft]).done;
    copyFileSync(draft, file);
    console.log(name, kind, `${(statSync(file).size / 1e6).toFixed(2)} MB`);
  };
  const queue = ["mp4", "webm"].flatMap((kind) => names.map((name) => [name, kind]));
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await make(...next);
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** Every video of the chosen films: [name, film, shape, part]. */
const jobs = Object.entries(FILMS)
  .filter(([film]) => !wanted.length || wanted.includes(film))
  .flatMap(([film, shapes]) => Object.keys(shapes).map((shape) => [film, shape]))
  .filter(([, shape]) => !only || shape === only)
  .flatMap(([film, shape]) => (film === "operate" && !stills ? ["open", "loop"] : ["open"]).map((part) => [`${film}-${part === "loop" ? "loop-" : ""}${shape}`, film, shape, part]));

if (args.includes("--encode")) {
  await encode(jobs.map(([name]) => name));
  process.exit(0);
}

const { outputFiles } = await build({ entryPoints: [join(root, "films/studio.ts")], bundle: true, format: "iife", write: false, target: "chrome120" });
const page = `<!doctype html><meta charset="utf-8"><style>@font-face{font-family:Inter;font-weight:100 900;src:url(/inter.woff2)}body{margin:0;background:#000;font-family:Inter}</style><p style="position:absolute;opacity:0">Aa<b>Aa</b></p><canvas></canvas><script src="/studio.js"></script>`;
const pictures = new Map();
let master;
const server = createServer((request, response) => {
  const path = decodeURIComponent(request.url.split("?")[0]);
  if (request.method === "PUT") {
    const parts = [];
    request.on("data", (d) => parts.push(d));
    request.on("end", () => {
      const name = path.replace("/save/", "");
      const body = Buffer.concat(parts);
      if (name.endsWith(".frame")) return void master.child.stdin.write(body, () => response.end("ok"));
      if (name.endsWith(".png") && !stills) pictures.set(name, body);
      else writeFileSync(join(out, name), body);
      response.end("ok");
    });
    return;
  }
  const send = (type, body) => response.writeHead(200, { "Content-Type": type }).end(body);
  if (path === "/") return send("text/html", page);
  if (path === "/studio.js") return send("text/javascript", outputFiles[0].contents);
  if (path.startsWith("/light/")) return send("image/webp", readFileSync(join(root, "films", path)));
  if (path === "/inter.woff2" && existsSync(join(root, "films/inter.woff2"))) return send("font/woff2", readFileSync(join(root, "films/inter.woff2")));
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
if (!chromePath) throw new Error("Google Chrome was not found");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Opens Chrome and returns a way to run code in its page. */
async function open(flags) {
  const profile = mkdtempSync(join(tmpdir(), "film-chrome-"));
  const debug = 9400 + Math.floor(Math.random() * 400);
  const chrome = spawn(chromePath, ["--headless=new", "--no-first-run", ...flags, `--remote-debugging-port=${debug}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  const close = async () => {
    chrome.kill();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  };
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(200);
    target = await fetch(`http://127.0.0.1:${debug}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === "page")).catch(() => null);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (socket.onopen = r));
  let id = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) waiting.get(m.id)?.(m.result ?? m.error);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") console.error("  page:", m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 900));
  };
  const send = (method, params = {}) => new Promise((r) => waiting.set(++id, r) && socket.send(JSON.stringify({ id, method, params })));
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send("Runtime.enable");
  const go = async () => {
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    for (let i = 0; i < 80; i++) {
      await sleep(100);
      if (await evaluate("typeof run === 'function' && document.readyState === 'complete'").catch(() => false)) return;
    }
    throw new Error("The studio page did not open");
  };
  await go();
  const card = await evaluate(`(() => { const g = document.createElement("canvas").getContext("webgl2"); return g && g.getParameter(g.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL); })()`);
  return { card, go, evaluate, close };
}

let studio;
let status = 0;
try {
  // The fast card first, then whatever the system offers
  for (const flags of [["--force_high_performance_gpu", "--use-angle=vulkan", "--ignore-gpu-blocklist"], []]) {
    studio = await open(flags);
    if (studio.card) break;
    await studio.close();
  }
  if (!studio.card) throw new Error("No graphics card that can run WebGL 2");
  console.log("Shooting on", studio.card.slice(0, 70));

  for (const [name, film, shape, part] of jobs) {
    const frame = FILMS[film][shape];
    const fps = part === "loop" ? 30 : 60;
    const job = { film, part, name, stills, samples: part === "loop" ? Math.min(samples, 8) : samples, fps, ...frame };
    if (!stills) {
      const size = `${Math.round(frame.width * frame.ratio)}x${Math.round(frame.height * frame.ratio)}`;
      const colour = "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p10le";
      master = run(["-f", "rawvideo", "-pix_fmt", "rgba", "-s", size, "-r", String(fps), "-i", "-", "-vf", colour, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "4", ...COLOUR, join(masters, `${name}.mkv`)]);
    }
    await studio.go();
    await studio.evaluate("document.fonts.ready.then(() => 1)");
    const started = Date.now();
    const result = await studio.evaluate(`run(${JSON.stringify(job)})`);
    master?.child.stdin.end();
    await master?.done;
    console.log(name, result.size.join("x"), stills ? out : `${result.frames} frames, copy at ${result.copyAt}s`, `${Math.round((Date.now() - started) / 1000)}s`);
    for (const [file, body] of pictures) await sharp(body).webp({ quality: 86, effort: 6 }).toFile(join(out, file.replace(".png", ".webp")));
    pictures.clear();
  }
  if (!stills && !args.includes("--shoot")) await encode(jobs.map(([name]) => name));
} catch (error) {
  console.error(error);
  status = 1;
} finally {
  await studio?.close();
  server.close();
}
process.exit(status);
