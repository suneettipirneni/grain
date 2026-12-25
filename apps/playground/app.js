const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const bytes = (n) => n.toLocaleString("en-US") + " B";
const code = $("#code"),
  paint = $("#paint"),
  output = $("#result"),
  examples = $("#examples");
document.querySelectorAll("[data-icon]").forEach((el) => (el.innerHTML = icons[el.dataset.icon]));
const pages = [
  [
    "Extract",
    "extract.ts",
    "Only <code>extract()</code> contacts npm. It returns a model in memory. You choose whether to save it.",
  ],
  [
    "Store",
    "example.ts",
    "Pass the extracted model to <code>db.save()</code>. It writes the index and declaration bodies together. The next session can query them offline.",
  ],
  [
    "Query",
    "queries.ts",
    "Edit the path or fields and run locally. <b>AQL rows</b> shows the selected data. <b>Reads</b> shows the result size and query time.",
  ],
  [
    "Route",
    "route.tsx",
    "Preload the selected export. The app router can use the result to set the HTTP status and preserve the chosen binding in the URL.",
  ],
  [
    "React",
    "Reference.tsx",
    "The component reads the loader’s cached rows through Suspense. It owns the choice between a missing export, multiple bindings and a list of overloads.",
  ],
  [
    "Check",
    "check.sh",
    "Validate references in guides against the candidate snapshot before switching the published version.",
  ],
];
const queryText = (path, alias = "djs", mode = "detail") => {
  const sig =
    mode === "index"
      ? ""
      : mode === "text"
        ? "\n      signature: { text: true },"
        : "\n      signature: {\n        text: true,\n        parameters: {\n          name: true, type_text: true,\n          optional: true,\n        },\n        result: true,\n      },";
  const pkg = libraryState?.packages.find((r) => r.alias === alias);
  const spec = pkg
    ? pkg.name + "@" + pkg.version
    : alias === "types"
      ? "discord-api-types@0.38.63"
      : "discord.js@14.28.1";
  const entry = pkg?.entry ?? (alias === "types" ? "./v10" : ".");
  const arg = JSON.stringify(spec) + (entry === "." ? "" : ", " + JSON.stringify(entry));
  const source =
    innerWidth <= 550 || arg.length > 26 ? "db.package(\n  " + arg + "\n)" : "db.package(" + arg + ")";
  return (
    "const query = " +
    source +
    ".exports\n  .where({ path: [" +
    path.map((x) => JSON.stringify(x)).join(", ") +
    "] })\n  .select({\n    symbolId: true,\n    path: true,\n    declarations: {\n      kind: true," +
    sig +
    "\n    },\n  })\n\nawait db.all(query)"
  );
};
let libraryState = null;
const requests = new Map();
const samples = {};
for (const name of ["login", "on", "fetchStickerPacks", "isReady", "destroy", "signIn"])
  samples["Client." + name] = queryText(["Client", name]);
samples["Client children"] = files["children.ts"];
samples.APIUser = queryText(["APIUser"], "types");
samples["Index only"] = queryText(["Client", "login"], "djs", "index");
samples["Signature text"] = queryText(["Client", "login"], "djs", "text");
samples["Client methods"] =
  'const pkg = select(Package).where(\n  eq(Package.name, "discord.js"), eq(Package.version, "14.28.1"),\n)\nconst methods = select(Method).from(\n  pkg.membersOf("Client"),\n)\n\nconst query = select({\n  name: Method.name,\n  kind: Method.kind,\n}).from(methods).where(\n  eq(Method.visibility, Visibility.Public),\n  ne(Method.hidden, true),\n).limit(30)\n\nawait db.all(query)';
samples["Packages"] = "await db.all(select(Package))";
examples.innerHTML =
  Object.keys(samples)
    .map((n) => "<option>" + n + "</option>")
    .join("") + "<option disabled>Custom query</option>";
let stage = 2,
  tab = "preview",
  file = "",
  draft = samples["Client.login"],
  base = draft,
  last = "",
  info = null,
  choice = -1,
  active = 1,
  counter = 0,
  worker,
  timeout;
const sym = new Set(
  "const function return if else import export from await async try finally type new true false typeof string void number boolean public static this undefined interface as null extends".split(
    " ",
  ),
);
function highlight(s) {
  const pattern = /(\/\/.*|'[^']*'|"[^"]*"|\b[A-Za-z_$][\w$]*\b)/g;
  return s
    .split(pattern)
    .map((v, i, a) => {
      const cls =
        i % 2 === 0
          ? ""
          : v.startsWith("//")
            ? "comment"
            : /^['"]/.test(v)
              ? "str"
              : sym.has(v)
                ? "kw"
                : /^[A-Z]/.test(v) || a[i + 1]?.startsWith("(")
                  ? "fn"
                  : "";
      return cls ? '<span class="' + cls + '">' + esc(v) + "</span>" : esc(v);
    })
    .join("");
}
function sync() {
  paint.scrollTop = code.scrollTop;
  paint.scrollLeft = code.scrollLeft;
}
function color() {
  const lines = code.value.split("\n");
  paint.innerHTML = lines
    .map(
      (s, i) =>
        '<span class="line ' + (i === active ? "active" : "") + '">' + (highlight(s) || " ") + "</span>",
    )
    .join("");
  sync();
}
function size() {
  const line = parseFloat(getComputedStyle(code).lineHeight);
  const count = code.value.split("\n").length;
  $(".editor").style.height =
    Math.min(
      line * (count + 1),
      innerWidth <= 870 ? Math.min(innerHeight * 0.53, 445) : Math.max(285, innerHeight - 305),
    ) + "px";
  sync();
}
function step(index, custom = "") {
  stage = index;
  file = custom;
  const [label, path, description] = pages[index] || [
    "",
    custom,
    "Supporting file from the discord.js app walkthrough.",
  ];
  const editable = stage === 2;
  $("#steps").innerHTML = pages
    .map(
      ([name], i) =>
        '<button data-stage="' + i + '" aria-pressed="' + (i === index) + '">' + name + "</button>",
    )
    .join("");
  $("#filename").textContent = path;
  $(".ts").textContent =
    path.endsWith(".js") || path.endsWith(".mjs")
      ? "JS"
      : path.endsWith(".sh")
        ? "$"
        : path.endsWith(".mdx")
          ? "MD"
          : "TS";
  $("#tools").hidden = !editable;
  code.readOnly = !editable;
  code.setAttribute("aria-label", editable ? "AQL query editor" : path);
  code.value = editable ? draft : files[path];
  code.scrollTop = code.scrollLeft = 0;
  $(".pane").scrollTop = 0;
  active = editable ? code.value.split("\n").findIndex((s) => s.includes(".where(")) : -1;
  const next = stage < 0 || stage === 5 ? 2 : stage + 1;
  $("#guide").innerHTML =
    "<p>" +
    description +
    '</p><div class="links"><button data-stage="' +
    next +
    '">' +
    (next === 2 && stage !== 1 ? "Open query" : "Next · " + pages[next][0]) +
    " " +
    icons["arrow-right"] +
    '</button><button id="help">' +
    (editable ? "Query guide" : "All files") +
    "</button></div>";
  $("#help").onclick = () => showFiles(editable);
  color();
  size();
}
function pick(name) {
  base = draft = samples[name];
  examples.value = name;
  tab = "preview";
  step(2);
  run();
}
examples.onchange = () => pick(examples.value);
$("#reset").onclick = () => {
  draft = base;
  examples.value = Object.keys(samples).find((k) => samples[k] === base) || "Custom query";
  step(2);
  run();
};
code.onscroll = sync;
function cursor() {
  active = code.value.slice(0, code.selectionStart).split("\n").length - 1;
  color();
}
code.oninput = () => {
  draft = code.value;
  examples.value = Object.keys(samples).find((k) => samples[k] === draft) || "Custom query";
  cursor();
  size();
  if (info) render();
};
code.onclick = code.onkeyup = cursor;
code.onkeydown = (e) => {
  if (code.readOnly) return;
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    run(true);
  }
};
window.addEventListener("resize", size);
document.fonts.ready.then(size);
function setup(filename = "grain.sqlite") {
  if (worker) worker.terminate();
  const decode = (v) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([decode(workerCode)], { type: "text/javascript" }));
  worker = new Worker(url);
  URL.revokeObjectURL(url);
  worker.onmessage = ({ data }) => {
    if (data.library) libraryState = data.library;
    if (requests.has(data.id)) {
      const req = requests.get(data.id);
      requests.delete(data.id);
      if (data.error) req.reject(Error(data.error));
      else req.resolve(data.result ?? data.reply);
      return;
    }
    if (data.id !== counter) return;
    clearTimeout(timeout);
    info = data;
    render();
    $("#live").textContent = data.error || data.result.rows.length + " results";
  };
  worker.onerror = () => {
    clearTimeout(timeout);
    info = { error: "Unable to start the local query worker. Open this file in a modern browser." };
    render();
  };

  const wasm = decode(sqlWasm);
  worker.postMessage({ filename, wasm }, [wasm.buffer]);
}
function run(jump = false, cold = false) {
  if (!libraryState?.packages.length) {
    welcome();
    if (jump) openLibrary("npm");
    return;
  }
  for (const key of ["preview", "rows", "cost"]) $("#" + key).disabled = false;
  if (!worker) setup();
  last = draft;
  choice = -1;
  info = null;
  clearTimeout(timeout);
  output.innerHTML = '<p class="subtle">Running locally…</p>';
  worker.postMessage({ id: ++counter, code: draft, cold });
  timeout = setTimeout(() => {
    worker.terminate();
    worker = null;
    info = { error: "Query timed out. Narrow your filters and try again." };
    render();
  }, 30000);
  if (jump && innerWidth <= 870) $(".right").scrollIntoView();
}
$("#run").onclick = () => run(true);
function table(labels, rows) {
  return (
    "<table><thead><tr>" +
    labels.map((l) => "<th>" + esc(l) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows.map((r) => "<tr>" + r.map((v) => "<td>" + v + "</td>").join("") + "</tr>").join("") +
    "</tbody></table>"
  );
}
function rowView(rows) {
  return '<pre class="raw">' + esc(JSON.stringify(rows, null, 2)) + "</pre>";
}
function preview(r) {
  if (r.kind !== "selection") {
    if (!r.rows.length) return "<h2>No matches</h2>";
    if (r.rows.includes(null)) return rowView(r.rows);
    const cols = Object.keys(r.rows[0]);
    if (cols.length > 4 || r.rows.some((row) => Object.values(row).some((v) => typeof v === "object")))
      return rowView(r.rows);
    return (
      "<h3>" +
      r.rows.length +
      " rows" +
      (r.capped ? " · limited" : "") +
      "</h3>" +
      table(
        cols,
        r.rows.map((row) => cols.map((k) => esc(row[k]))),
      )
    );
  }
  const { path, name, version, entry, rows } = r;
  const method = path.at(-1) || name;
  const login = path.join(".") === "Client.login" && r.alias === "djs";
  let html =
    '<code class="url">/npm/' +
    [name, version, ...path].map(esc).join("/") +
    '</code><div class="title">' +
    (name === "discord.js" || name === "discord-api-types" ? icons.discord : "") +
    "<strong>" +
    esc(name) +
    "</strong><span>" +
    esc(version) +
    (entry === "." ? "" : " · " + esc(entry)) +
    "</span></div>";
  if (!rows.length)
    return (
      html +
      "<h2>Export not found</h2><p>No public match for <code>" +
      esc(path.join(".")) +
      '</code> in this snapshot.</p><button class="secondary" data-pick="Client.login">Try Client.login</button>'
    );
  if (rows.length > 1 && choice === -1) {
    return (
      html +
      "<h2>" +
      esc(method) +
      "()</h2><p>" +
      rows.length +
      " different bindings match this path. Choose one to inspect its declarations.</p>" +
      rows
        .map(
          (v, i) =>
            '<button class="choice" data-choice="' +
            i +
            '">Binding ' +
            (i + 1) +
            " · " +
            (v.declarations?.length ?? "Unselected") +
            " declaration(s)<code>" +
            esc(v.declarations?.[0]?.signature?.text || v.symbolId) +
            "</code></button>",
        )
        .join("")
    );
  }
  if (choice !== -1) html += '<button class="text" data-choice="-1">← All bindings</button>';
  const row = rows[choice === -1 ? 0 : choice];
  if (!row.declarations?.length) return html + rowView([row]);
  const kind = row.declarations[0].kind;
  const parents = path
    .slice(0, -1)
    .map((p, i) => '<button data-parent="' + i + '">' + esc(p) + "</button> / ")
    .join("");
  html +=
    '<div class="crumb">' +
    parents +
    esc(kind === "method" ? "Methods" : kind === "interface" ? "Interfaces" : (kind ?? "Exports")) +
    "</div><h2>" +
    esc(method) +
    (["method", "function"].includes(kind) ? "()" : "") +
    "</h2>";
  if (login && row.declarations[0]?.signature?.text)
    html += '<p class="desc">Logs the client in, establishing a WebSocket connection to Discord.</p>';
  for (const [i, d] of row.declarations.entries()) {
    if (row.declarations.length > 1) html += "<h3>Overload " + (i + 1) + "</h3>";
    if (d.documentation?.summary) html += "<p>" + esc(d.documentation.summary) + "</p>";
    const sig = d.signature;
    if (!sig) {
      html += rowView([d]);
      continue;
    }
    if (sig.text)
      html +=
        '<div class="viewTools"><button class="text" data-view-mode="expand" data-overload="' +
        i +
        '">Expand</button><button class="text" data-view-mode="simplify" data-overload="' +
        i +
        '">Simplify</button><button class="text" data-original>Original</button><small role="status"></small></div>';
    if (sig.text)
      html += '<pre class="sig">' + highlight(sig.text.replace(/^public /, "").replace(/;$/, "")) + "</pre>";
    if (sig.parameters?.length)
      html +=
        "<h3>Parameters</h3>" +
        table(
          login ? ["Name", "Type", "Description"] : ["Name", "Type"],
          sig.parameters.map((p) => [
            "<code>" + esc(p.name) + "</code>",
            "<code>" +
              highlight(p.type_text || "") +
              "</code>" +
              (p.optional ? ' <span class="pill">optional</span>' : ""),
            ...(login ? ["Token of the account to log in with."] : []),
          ]),
        );
    if (sig.result)
      html +=
        "<h3>Returns</h3>" +
        table(login ? ["Type", "Description"] : ["Type"], [
          ["<code>" + highlight(sig.result) + "</code>", ...(login ? ["Token of the account used."] : [])],
        ]);
    if (!sig.text && !sig.parameters?.length && !sig.result) html += rowView([d]);
  }
  if (login && row.declarations[0]?.signature?.text)
    html +=
      '<p class="foot">Description and table notes from discord.js Client.js. The saved declaration has no summary.</p>';
  return html;
}
function readView(r, s, ms) {
  return (
    "<h2>Local reads</h2><p>" +
    ms +
    " ms in the browser worker</p><h3>SQLite</h3>" +
    table(["Result", "JSON size"], [[r.rows.length + " rows", bytes(s.rowBytes)]]) +
    '<p class="foot">Size measures the serialized selection. SQLite page reads and the initial file load are separate. Expanding a type requests additional local declarations.</p><button id="warm" class="secondary">Run again</button>'
  );
}
function render() {
  for (const k of ["preview", "rows", "cost"]) $("#" + k).setAttribute("aria-pressed", k === tab);
  if (!info) return;
  const { error, result: r, stats, ms } = info;
  if (r?.name) $("#pkgLabel").textContent = r.name;
  let body = draft !== last ? '<p class="dirty">Showing the last run. Run again to see edits.</p>' : "";
  if (error)
    body +=
      '<h3 class="error">Query error</h3><pre class="raw">' +
      esc(error) +
      '</pre><button class="text" onclick="openLibrary()">Open packages</button>';
  else if (tab === "preview") body += preview(r);
  else if (tab === "rows")
    body +=
      '<div class="linehead"><b>' +
      r.rows.length +
      (r.capped ? " (limited)" : "") +
      " row" +
      (r.rows.length === 1 ? "" : "s") +
      " · " +
      bytes(stats.rowBytes) +
      '</b><button id="json" class="text">Copy JSON</button></div>' +
      rowView(r.rows);
  else body += readView(r, stats, ms);
  output.innerHTML = body;
  output.scrollTop = 0;
}
for (const k of ["preview", "rows", "cost"])
  $("#" + k).onclick = () => {
    tab = k;
    render();
  };
async function copy(value, label) {
  const prev = label.textContent;
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const box = document.createElement("textarea");
    box.value = value;
    document.body.append(box);
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    if (!ok) {
      label.textContent = "Select manually";
      setTimeout(() => (label.textContent = prev), 1600);
      return;
    }
  }
  label.textContent = "Copied";
  setTimeout(() => (label.textContent = prev), 1200);
}
$("#copy").onclick = () => copy(code.value, $("#copyLabel"));
const dialog = $("dialog");
function showFiles(help = false) {
  $(".top h2").textContent = help ? "Query guide" : "Files";
  const groups = {
    Walkthrough: ["extract.ts", "example.ts", "view.ts", "route.tsx", "Reference.tsx", "check.sh"],
    Playground: ["client.js", "engine.js", "view-input.js", "NOTICE.txt"],
  };
  $("#filelist").innerHTML = help
    ? '<p>Choose an example above the preview. Edit the query and press ⌘ or Ctrl + Enter to run it locally.</p><h3>TypeScript selection</h3><p><code>db.package("discord.js@14.28.1").exports</code> uses discord.js 14.28.1. Use <code>db.package("discord-api-types@0.38.63", "./v10")</code> for discord-api-types 0.38.63 at ./v10. Use <code>api.declarations.where({ name: "Client" })</code> to find a declaration by name. Select <code>children: { name: true }</code> for its immediate members.</p><h3>Existing AQL</h3><p>Try the Client methods example. Use const declarations and one db.all or db.get call. Relational results display up to 100 rows. The editor only accepts supported expressions.</p><h3>Try a query</h3>' +
      ["Index only", "Signature text", "Client methods", "Packages"]
        .map((n) => '<button class="text" data-pick="' + n + '">' + n + "</button>")
        .join("")
    : Object.entries(groups)
        .map(
          ([g, paths]) =>
            "<h3>" +
            g +
            "</h3>" +
            paths.map((p) => '<button data-file="' + p + '">' + p + "</button>").join(""),
        )
        .join("");
  dialog.showModal();
}
$("#files").onclick = () => showFiles();
$("#close").onclick = () => dialog.close();
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.stage !== undefined) step(+d.stage);
  if (d.file) {
    dialog.close();
    step(-1, d.file);
  }
  if (d.pick) {
    dialog.close();
    pick(d.pick);
  }
  if (d.choice !== undefined) {
    choice = +d.choice;
    render();
  }
  if (d.parent !== undefined) {
    draft = queryText(info.result.path.slice(0, +d.parent + 1), info.result.alias);
    examples.value = "Custom query";
    step(2);
    run();
  }

  if (b.id === "warm") run();
  if (b.id === "json") copy(JSON.stringify(info.result.rows, null, 2), b);
});
step(2);

output.addEventListener("click", async (event) => {
  const btn = event.target.closest("button");
  if (!btn) return;
  if (btn.hasAttribute("data-original")) {
    render();
    return;
  }
  const mode = btn.dataset.viewMode;
  if (!mode) return;
  const { alias, path } = info.result;
  const bar = btn.parentElement,
    target = bar.nextElementSibling,
    status = bar.querySelector("small");
  const ticket = Symbol();
  bar.request = ticket;
  status.textContent = "Reading local types…";
  try {
    const input = await send({
      op: "view",
      alias,
      path,
      binding: Math.max(0, choice),
      overload: Number(btn.dataset.overload),
    });
    const view = await compute({ view: { ...input, mode, depth: 3 } });
    if (ticket !== bar.request) return;
    let indent = 0;
    target.innerHTML = view.text
      .split("\n")
      .map((line) => {
        if (line.trimStart().startsWith("}")) indent = Math.max(0, indent - 1);
        const padding = indent * 2 - line.length + line.trimStart().length;
        if (line.trimEnd().endsWith("{")) indent++;
        return '<span style="padding-left:' + Math.max(0, padding) + 'ch">' + highlight(line) + "</span>";
      })
      .join("\n");
    status.textContent = view.limited
      ? "View limit reached"
      : view.text === input.model.packages[0].symbols.find((s) => s.id === input.id)?.signature.text
        ? "Unchanged"
        : mode === "expand"
          ? "Expanded"
          : "Simplified";
  } catch (error) {
    if (ticket === bar.request) status.textContent = error.message;
  }
});
