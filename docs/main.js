/* Draws one line per option, from the shelf to wherever it went out. RUN comes from run.js, which is a real saved run. */
(() => {
  const $ = (q, el = document) => el.querySelector(q);
  const $$ = (q, el = document) => [...el.querySelectorAll(q)];
  const make = (tag, props = {}, kids = []) => {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...kids);
    return el;
  };
  const svg = (tag, attrs) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  const { games, seats, ties, grid } = RUN;
  const game = new Map(games.map((g) => [g.id, g]));
  const name = (id) => game.get(id).name;
  const rounds = ["first round", "quarterfinals", "semifinals", "final"];
  const story = $(".story");
  const lines = $(".lines");
  const gates = $$("[data-gate]");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const final = ties.at(-1);
  let followed = "";
  let marks = [];

  // Boxes, lists and the follow menu
  const box = (id, tall) => {
    const b = make("button", { className: "box", textContent: name(id), title: name(id), onclick: () => follow(id) });
    b.dataset.id = id;
    if (tall) b.style.height = `${tall}%`;
    return b;
  };
  games.forEach((g, i) => {
    const b = box(g.id, Math.min(100, 62 + g.name.length * 1.35 + ((i * 7) % 5) * 2));
    b.tabIndex = -1; // The menu offers the same choices without 50 tab stops.
    $(".shelf").append(b);
  });
  seats.forEach((id) => $(".seats").append(box(id)));
  $$(".names").forEach((ul) => {
    for (const g of games.filter((x) => x.out === ul.dataset.out)) {
      const b = make("button", { textContent: g.name, onclick: () => follow(g.id) });
      b.dataset.id = g.id;
      ul.append(make("li", {}, [b]));
    }
  });
  const menu = $("#follow");
  [...games].sort((a, b) => a.name.localeCompare(b.name)).forEach((g) => menu.append(make("option", { value: g.id, textContent: g.name })));
  menu.onchange = () => follow(menu.value);

  // The knockout. Each match sits halfway between the two games that play it.
  const cup = $(".knockout");
  const nodes = ties.filter((t) => !t.bye).map((t) => {
    const el = make("button", { className: t === final ? "node last" : "node", textContent: name(t.winner), onclick: () => show(t) });
    el.setAttribute("aria-label", `${name(t.winner)} beat ${name(t.winner === t.a ? t.b : t.a)} in the ${rounds[t.round]}. Show why`);
    el.dataset.id = t.winner;
    cup.append(el);
    return { t, el };
  });
  function show(t) {
    const loser = t.winner === t.a ? t.b : t.a;
    nodes.forEach((n) => n.el.setAttribute("aria-pressed", String(n.t === t)));
    $(".judge").replaceChildren(
      make("h3", { textContent: `${name(t.winner)} beat ${name(loser)}` }),
      make("p", { textContent: t.reason }),
    );
  }

  function follow(id) {
    followed = id;
    menu.value = id;
    $$("[data-id]").forEach((el) => el.classList.toggle("follow", el.dataset.id === id));
    $(".fate").textContent = id ? game.get(id).fate : "";
    draw();
  }

  function draw() {
    const from = story.getBoundingClientRect();
    const at = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left - from.left, right: r.right - from.left, top: r.top - from.top, bottom: r.bottom - from.top, mid: (r.left + r.right) / 2 - from.left };
    };
    lines.setAttribute("viewBox", `0 0 ${from.width} ${from.height}`);
    const routes = new Map(games.map((g) => [g.id, []]));
    const seatAt = new Map($$(".seats .box").map((el) => [el.dataset.id, at(el)]));
    $$(".shelf .box").forEach((el) => routes.get(el.dataset.id).push([at(el).mid, at(el).bottom]));

    // Through each rule in turn. Games that fail stop on it; the rest close up.
    let left = games.map((g) => g.id);
    marks = [];
    const neck = at($(".first .words")).top;
    for (const el of gates) {
      const g = at(el);
      const pad = 14;
      const width = left.length * Math.min(17, (g.right - g.left - pad * 2) / games.length);
      const start = g.mid - width / 2;
      left.forEach((id, i) => {
        const x = start + (width * (i + 0.5)) / left.length;
        const out = game.get(id).out === el.dataset.gate;
        if (el === gates[0]) routes.get(id).push([x, neck]); // Clear of the first block of text
        routes.get(id).push([x, g.top - (out ? 6 : 0)]);
        if (!out) routes.get(id).push([x, g.bottom]);
      });
      left = left.filter((id) => game.get(id).out !== el.dataset.gate);
      marks.push({ y: g.bottom, left: left.length });
    }

    // Into the twelve boxes, then down the bracket
    const c = at(cup);
    const x = new Map([...seatAt].map(([id, r]) => [id, r.mid]));
    seats.forEach((id) => routes.get(id).push([x.get(id), seatAt.get(id).top], [x.get(id), seatAt.get(id).bottom]));
    const step = (c.bottom - c.top) / 4;
    for (const { t, el } of nodes) {
      const mid = (x.get(t.a) + x.get(t.b)) / 2;
      const y = c.top + step * (t.round + 0.62);
      el.style.left = `${mid - c.left}px`;
      el.style.top = `${y - c.top}px`;
      for (const id of [t.a, t.b]) routes.get(id).push([mid, y, "tie"]);
      x.set(t.winner, mid);
    }
    for (let r = 0; r < 4; r++) marks.push({ y: c.top + step * (r + 0.62), left: [8, 4, 2, 1][r] });

    const order = [...games].sort((a, b) => (a.id === followed) - (b.id === followed));
    const kids = [];
    for (const g of order) {
      const pts = routes.get(g.id);
      let d = "";
      pts.forEach(([px, py, tie], i) => {
        if (!i) return void (d = `M${px} ${py}`);
        const [qx, qy] = pts[i - 1];
        const bend = (qy + py) / 2;
        d += tie ? `V${py - step * 0.42}H${px}V${py}` : `C${qx} ${bend} ${px} ${bend} ${px} ${py}`;
      });
      const on = g.id === followed ? " follow" : "";
      kids.push(svg("path", { d, class: (["cup", "final"].includes(g.out) ? "" : "out") + on }));
      if (g.out !== "final") kids.push(svg("circle", { cx: pts.at(-1)[0], cy: pts.at(-1)[1], r: on ? 6 : 4, class: on }));
    }
    // The champion's line turns yellow once it has won.
    const semi = nodes.filter((n) => n.t.round === 2 && n.t.winner === final.winner)[0];
    const s = at(semi.el), f = at(nodes.at(-1).el);
    kids.push(svg("path", { d: `M${s.mid} ${s.bottom}V${c.top + step * 3.2}H${f.mid}V${f.top}`, class: "won" }));
    $("g", lines).replaceChildren(...kids);
    reveal();
  }

  // The lines are drawn as far as the reader has scrolled.
  let seen = 0;
  function reveal() {
    const top = story.getBoundingClientRect().top;
    const y = innerHeight * 0.8 - top;
    seen = still.matches ? 1e6 : Math.max(seen, y);
    $("#shown rect").setAttribute("height", seen);
    const passed = marks.filter((m) => m.y < innerHeight * 0.7 - top).at(-1);
    const n = passed ? passed.left : games.length;
    $(".count").replaceChildren(make("b", { textContent: n }), n === 1 ? "winner" : "left");
  }

  $$(".cmd").forEach((el) => {
    const b = $("button", el);
    b.onclick = async () => {
      try {
        await navigator.clipboard.writeText($("code", el).textContent);
        b.textContent = "Copied";
      } catch {
        getSelection().selectAllChildren($("code", el));
        b.textContent = "Selected";
      }
      setTimeout(() => (b.textContent = "Copy"), 1800);
    };
  });

  // Every finalist against every other, twice
  const table = $(".grid tbody");
  grid.forEach((row, i) => {
    const tr = make("tr", { className: i ? "" : "champ" }, [make("th", { scope: "row", textContent: name(row.id) })]);
    row.wins.forEach((w, j) => {
      const td = make("td", { className: i === j ? "self" : ["none", "one", "two"][w] });
      if (i !== j) {
        td.title = `${name(row.id)} won ${w} of 2 against ${name(grid[j].id)}`;
        td.setAttribute("aria-label", td.title);
      }
      tr.append(td);
    });
    tr.append(make("td", { className: "sum", textContent: row.total }));
    table.append(tr);
  });

  show(final);
  follow("");
  addEventListener("scroll", () => requestAnimationFrame(reveal), { passive: true });
  new ResizeObserver(draw).observe(story);
  document.fonts.ready.then(draw);
})();
