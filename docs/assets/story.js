const page = document.documentElement;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const one = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const pause = ms => new Promise(done => { setTimeout(done, ms); });

const LOOKS = {
  moneo: { says: "Moneo, as it comes", words: /light|white|bright|moneo|default|original|normal|reset|clean|simple|lime/ },
  dark: { says: "Dark", words: /dark|night|black|midnight/ },
  linen: { says: "Warm, like paper", words: /warm|paper|linen|book|serif|cozy|cosy|beige|cream|orange|brown|read/ },
  terminal: { says: "An old terminal", words: /terminal|hack|matrix|code|retro|mono|console|80s|nerd/ },
  orchid: { says: "Orchid", words: /purple|violet|pink|orchid|lilac|flower|soft|round/ },
  forest: { says: "Forest", words: /green|forest|nature|gold|tree|jungle|lux/ },
  harbor: { says: "Harbor", words: /blue|sea|ocean|sky|harbou?r|water|calm|cool|ice/ },
  calm: { says: "Goals first", words: /goal|saving|dream|first|trip/ },
};
const names = Object.keys(LOOKS);
let look = "moneo", hero = null, touched = false;

const picture = name => `assets/looks/${name}.webp`;

function dress(name) {
  look = name;
  page.dataset.look = name;
  one("[data-still]").src = picture(name);
  one("[data-tall]").srcset = picture(`${name}-tall`);
  one("[data-look-wide]").src = picture(name);
  one("[data-look-phone]").src = picture(`${name}-phone`);
  one("meta[name=theme-color]").content = getComputedStyle(page).getPropertyValue("--bg").trim();
  one("[data-look-status]").textContent = `Moneo now looks like this: ${LOOKS[name].says}`;
}

async function change(name, at) {
  if (name === look) return;
  await hero?.warm([name]);
  if (calm || !document.startViewTransition) {
    hero?.show(name, at);
    dress(name);
    return;
  }
  const transition = document.startViewTransition(() => { dress(name); hero?.show(name, at); });
  await transition.ready.then(() => {
    const reach = Math.hypot(Math.max(at.x, innerWidth - at.x), Math.max(at.y, innerHeight - at.y));
    page.animate({ clipPath: [`circle(0 at ${at.x}px ${at.y}px)`, `circle(${reach}px at ${at.x}px ${at.y}px)`] }, { duration: 1000, easing: "cubic-bezier(.45,0,.4,1)", pseudoElement: "::view-transition-new(root)" });
  }, () => undefined);
}

const middle = element => { const box = element.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; };
const next = () => names[(names.indexOf(look) + 1) % names.length];
const understood = text => names.find(name => LOOKS[name].words.test(text.toLowerCase()));

const ask = one("[data-ask]"), wish = ask.elements.wish, stage = one("[data-stage]");
const take = () => { touched = true; };
wish.addEventListener("focus", () => { if (!touched) wish.value = ""; take(); });
ask.addEventListener("submit", event => {
  event.preventDefault();
  take();
  const known = understood(wish.value);
  one("[data-note]").hidden = Boolean(known);
  change(known ?? next(), middle(ask.querySelector("button")));
  wish.select();
});
for (const button of all("[data-wish]")) button.addEventListener("click", () => {
  take();
  wish.value = button.textContent;
  one("[data-note]").hidden = true;
  change(button.dataset.wish === "next" ? next() : button.dataset.wish, middle(button));
});
stage.addEventListener("click", event => {
  take();
  change(next(), event.detail ? { x: event.clientX, y: event.clientY } : middle(stage));
});

async function showOff() {
  for (const [text, name] of [["Make it dark", "dark"], ["Warm, like paper", "linen"], ["Like an old terminal", "terminal"], ["Back to normal", "moneo"]]) {
    await pause(2200);
    for (let length = 1; length <= text.length; length++) {
      if (touched || scrollY > innerHeight * 0.6) { if (!touched) wish.value = ""; return; }
      wish.value = text.slice(0, length);
      await pause(48);
    }
    await pause(420);
    if (touched) return;
    await change(name, middle(ask.querySelector("button")));
  }
  await pause(1200);
  if (!touched) wish.value = "";
}

async function setUp3d() {
  if (calm) return;
  const { mountHero, mountCube } = await import("./hero.js");
  hero = await mountHero({ canvas: one("[data-hero-canvas]"), stage, look });
  one("[data-hero]").classList.add("live");
  mountCube(one("[data-cube]"));
  showOff();
  hero.warm(names);
}

const whenSeen = (element, act, share = 0.45) => new IntersectionObserver(([entry], watcher) => {
  if (entry.isIntersecting) { watcher.disconnect(); act(); }
}, { threshold: share }).observe(element);

const sort = one("[data-sort]");
if (!calm) {
  sort.classList.add("raw-now");
  whenSeen(sort.querySelector(".rows"), () => setTimeout(() => sort.classList.remove("raw-now"), 700));
}

const call = one("[data-call]"), said = all(".said span"), tasks = all(".call-phone li"), state = one("[data-call-state]");
const answers = tasks.map(task => task.querySelector("span").textContent);
let round = 0;
async function ring() {
  const mine = ++round, still = () => mine === round;
  call.classList.add("talking");
  state.textContent = "Listening";
  for (const part of [...said, ...tasks]) part.classList.add("later");
  for (const [index, task] of tasks.entries()) {
    await pause(index ? 1100 : 600);
    if (!still()) return;
    said[index].classList.remove("later");
    await pause(500);
    if (!still()) return;
    const answer = task.querySelector("span");
    answer.textContent = answer.dataset.wait;
    task.classList.add("working");
    task.classList.remove("later");
  }
  state.textContent = "Working on it";
  for (const [index, task] of tasks.entries()) {
    await pause(1300);
    if (!still()) return;
    task.classList.remove("working");
    task.querySelector("span").textContent = answers[index];
  }
  state.textContent = "All done";
  call.classList.remove("talking");
}
one("[data-call-again]").addEventListener("click", ring);
if (!calm) whenSeen(one(".call-phone"), ring);

const result = one("[data-result]");
const RESULTS = {
  read: ["Your agent answers", "19 payments have no category. I can’t change them."],
  suggest: ["Waiting in your Inbox", "Sort 19 payments into categories", "Accept", "No"],
  write: ["Done, and in your log", "19 payments sorted into categories", "Undo"],
};
const AFTER = { Accept: "19 payments sorted", No: "Nothing changed", Undo: "19 payments are back as they were" };
function tell([small, text, ...buttons]) {
  const line = document.createElement("p"), hint = document.createElement("small");
  hint.textContent = small;
  line.append(hint, text);
  result.replaceChildren(line, ...buttons.map(label => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => tell(["You decided", AFTER[label]]));
    return button;
  }));
}
one("[data-modes]").addEventListener("change", event => tell(RESULTS[event.target.value]));
tell(RESULTS[one("[data-modes] input:checked").value]);

const film = one("[data-film]");
one("[data-film-play]").addEventListener("click", () => {
  film.parentElement.classList.add("playing");
  film.controls = true;
  film.play();
  film.focus();
});

setUp3d().catch(() => one("[data-hero]").classList.remove("live"));
