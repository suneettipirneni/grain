const library = $("#library");
let db,
  activeAlias = "",
  seq = 0,
  notice = "";
// Only the review step offers a model to save or discard.
let importing = { status: "idle" };
const working = () => importing.status === "extracting" || importing.status === "saving";
const label = (p) => p.name + "@" + p.version + (p.entry === "." ? "" : " · " + p.entry);
const keyOf = (p) => p.name + "@" + p.version;
function welcome() {
  clearQuery();
  for (const key of ["preview", "rows", "cost"]) $("#" + key).disabled = true;
  output.innerHTML =
    '<div class="intro"><div class="eyebrow">Local SQLite · grain.sqlite</div><h2>Choose your first package</h2><p>Extract an npm package in your browser, then save it to query its declarations offline.</p><button class="primary" id="start">Explore npm ' +
    icons["arrow-right"] +
    '</button><hr><h3>Try the discord.js example</h3><p>Two pre-extracted packages are included. Save them locally to run the example without a network connection.</p><pre class="sig">' +
    highlight('const db = await sqlite("grain.sqlite")\nawait db.save(models)') +
    '</pre><button id="firstDemo" class="secondary">Save demo to SQLite</button><p id="firstStatus" role="status"></p></div>';
  $("#start").onclick = () => openLibrary("npm");
  if (!packed) {
    $(".intro hr").remove();
    $(".intro h3").remove();
    $(".intro .sig").remove();
    $(".intro p:last-of-type").remove();
    $("#firstDemo").remove();
    $(".intro p:nth-of-type(2)")?.remove();
    return;
  }
  $("#firstDemo").onclick = loadDemo;
}
async function loadDemo(e) {
  const button = e.currentTarget;
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const models = await unpack(packed).json();
    await db.save(models);
    library.close();
    pick("Client.login");
  } catch (e) {
    button.disabled = false;
    button.textContent = "Try again";
    $(library.open ? "#status" : "#firstStatus").textContent = e.message;
  }
}
function header(view) {
  const tabs = [
    ["local", "Stored packages"],
    ["npm", "Add from npm"],
    ["pins", "Snapshots"],
  ];
  return (
    '<div class="top"><h2>Packages</h2><button id="dismiss" aria-label="Close packages">' +
    icons.x +
    "</button></div><nav>" +
    tabs
      .map(
        ([id, title]) =>
          '<button data-view="' + id + '" aria-pressed="' + (id === view) + '">' + title + "</button>",
      )
      .join("") +
    '</nav><div id="libraryBody"></div>'
  );
}
function openLibrary(view = "local", alias = "") {
  if (!db) return;
  seq++;
  if (!library.open) library.showModal();
  library.innerHTML = header(view);
  library.scrollTop = 0;
  $("#dismiss").onclick = () => library.close();
  const body = $("#libraryBody");
  if (view === "npm") return addPackage(body);
  if (view === "pins") return snapshots(body);
  const packs = libraryState.packages;
  activeAlias = alias;
  body.innerHTML =
    '<div class="linehead"><b>grain.sqlite</b><span class="subtle">' +
    (libraryState.problem || (libraryState.saved ? "Saved on this device" : "Empty database")) +
    "</span></div>" +
    (packs.length
      ? '<select id="scope" aria-label="Filter by package"><option value="">All stored packages (' +
        packs.length +
        ")</option>" +
        packs.map((p) => '<option value="' + esc(p.alias) + '">' + esc(label(p)) + "</option>").join("") +
        '</select><input id="term" type="search" placeholder="Search names, types and members" aria-label="Search exports"><div id="hits"></div><div class="links"><button id="download">Download SQLite</button><button id="remove"></button></div>'
      : "<p>Your database is empty. Extract a package or save the bundled declarations.</p>") +
    (packed && (!packs.find((p) => p.alias === "djs") || !packs.find((p) => p.alias === "types"))
      ? '<button class="secondary" id="demo">Save demo to SQLite</button>'
      : "") +
    '<p role="status" id="status"></p>';
  if ($("#demo")) $("#demo").onclick = loadDemo;
  if (notice) {
    $("#status").textContent = notice;
    notice = "";
  }
  if (!packs.length) return;
  $("#scope").value = alias;
  $("#term").oninput = () => search();
  $("#scope").onchange = () => {
    activeAlias = $("#scope").value;
    search();
  };
  $("#download").onclick = async () => {
    const data = await send({ op: "export" });
    const a = document.createElement("a");
    a.download = "grain.sqlite";
    a.href = URL.createObjectURL(new Blob([data], { type: "application/vnd.sqlite3" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $("#remove").onclick = async () => {
    if ($("#remove").textContent !== "Remove this release and all its entries") {
      $("#remove").textContent = "Remove this release and all its entries";
      return;
    }
    try {
      await send({ op: "remove", alias: activeAlias });
      openLibrary();
      run();
    } catch (e) {
      $("#status").textContent = e.message;
    }
  };
  search();
  $("#term").focus();
}
async function search(limit = 50) {
  const id = ++seq;
  const term = $("#term").value;
  const selected = libraryState.packages.find((r) => r.alias === activeAlias);
  $("#remove").hidden = !selected || selected.pinned;
  $("#remove").textContent = "Remove from SQLite";
  const { rows, count } = await send({ op: "search", alias: activeAlias, term, limit });
  if (id !== seq || !$("#hits")) return;
  $("#hits").innerHTML =
    '<p class="subtle">' +
    count.toLocaleString() +
    (count === 1 ? " result" : " results") +
    (selected?.pinned ? " · Pinned by a snapshot" : "") +
    '</p><div id="resultsList">' +
    rows
      .map((r, i) => {
        const pkg = libraryState.packages.find((p) => p.alias === r.alias);
        return (
          '<button class="hit" data-index="' +
          i +
          '"><span><b>' +
          esc(r.path.join(".")) +
          "</b><small>" +
          esc(label(pkg)) +
          '</small></span><span class="kind">' +
          esc(r.kind) +
          "</span></button>"
        );
      })
      .join("") +
    (count > rows.length ? '<button class="secondary" id="more">Show more</button>' : "") +
    "</div>";
  $("#resultsList").onclick = (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.id === "more") {
      search(limit + 100);
      return;
    }
    const row = rows[Number(btn.dataset.index)];
    base = draft = queryText(row.path, row.alias);
    library.close();
    examples.value = "Custom query";
    tab = "preview";
    step(2);
    run();
  };
}
function snapshots(body) {
  const { packages, snapshots } = libraryState;
  const names = [...new Set(snapshots.map((s) => s.name))];
  body.innerHTML =
    "<p>Pin a set of stored packages under one name. Snapshots share the same SQLite rows.</p>" +
    names
      .map(
        (name, i) =>
          '<div class="pin"><div class="linehead"><b>' +
          esc(name) +
          '</b><button class="text" data-unpin="' +
          i +
          '">Unpin</button></div>' +
          snapshots
            .filter((s) => s.name === name)
            .map(
              (s) =>
                '<button class="text" data-alias="' +
                esc(s.alias) +
                '">' +
                esc(label(packages.find((r) => r.alias === s.alias))) +
                "</button>",
            )
            .join("") +
          "</div>",
      )
      .join("") +
    (packages.length
      ? '<input id="snapshot" placeholder="Snapshot name" aria-label="Snapshot name" maxlength="60">' +
        packages
          .map(
            (r, i) =>
              '<label class="pick"><input type="checkbox" checked value="' +
              i +
              '"> ' +
              esc(label(r)) +
              "</label>",
          )
          .join("") +
        '<button class="primary" id="savePin">Save snapshot</button>'
      : '<p class="foot">Save a package first.</p>') +
    '<p role="status" id="status"></p>';
  if ($("#savePin"))
    $("#savePin").onclick = async () => {
      try {
        await send({
          op: "save",
          name: $("#snapshot").value.trim(),
          aliases: [...body.querySelectorAll(":checked")].map((el) => packages[el.value].alias),
        });
        openLibrary("pins");
      } catch (e) {
        $("#status").textContent = e.message;
      }
    };
  body.querySelectorAll("[data-unpin]").forEach(
    (btn) =>
      (btn.onclick = async () => {
        await send({ op: "unpin", name: names[btn.dataset.unpin] });
        openLibrary("pins");
      }),
  );
}
function addPackage(body) {
  body.innerHTML =
    '<p>Enter a public npm package, optionally with a version or tag. Extraction runs locally and reads declarations only.</p><form id="addForm"><label>Package<input id="spec" required placeholder="nanoid@5.1.5" autocomplete="off" autocapitalize="none"></label><label>Entry point<input id="entry" placeholder="Default" autocomplete="off"></label><div class="chips">' +
    ["nanoid", "mitt", "zod", "@types/react"]
      .map((n) => '<button type="button" class="secondary" data-spec="' + n + '">' + n + "</button>")
      .join("") +
    '</div><pre id="snippet" class="raw"></pre><button class="primary" id="extract">Extract from npm</button></form><div role="status" id="status"></div>';
  const spec = $("#spec"),
    entry = $("#entry");
  const snippet = () =>
    ($("#snippet").innerHTML = highlight(
      "const model = await extract(\n  " +
        JSON.stringify(spec.value.trim() || "nanoid@5.1.5") +
        (entry.value.trim() ? ", " + JSON.stringify(entry.value.trim()) : "") +
        "\n)",
    ));
  const refresh = () => {
    snippet();
    if (working()) return;
    const match = libraryState.packages.find(
      (p) => keyOf(p) === spec.value.trim() && p.entry === (entry.value.trim() || "."),
    );
    $("#extract").textContent = match ? "Browse stored package" : "Extract from npm";
    $("#extract").dataset.match = match?.alias || "";
  };
  spec.oninput = entry.oninput = refresh;
  body.querySelectorAll("[data-spec]").forEach(
    (b) =>
      (b.onclick = () => {
        spec.value = b.dataset.spec;
        refresh();
        spec.focus();
      }),
  );
  refresh();
  if (importing.status === "review") review(importing.model);
  if (working()) {
    $("#status").textContent = "Working locally…";
    $("#extract").disabled = true;
  }
  $("#addForm").onsubmit = async (e) => {
    e.preventDefault();
    if (working()) return;
    if ($("#extract").dataset.match) {
      openLibrary("local", $("#extract").dataset.match);
      return;
    }
    const name = spec.value.trim();
    if (!name) return;
    importing = { status: "extracting" };
    $("#extract").disabled = true;
    $("#status").textContent = "Downloading declarations and extracting in the browser…";
    try {
      const model = await extract(name, entry.value.trim() || undefined);
      importing = { status: "review", model };
      if ($("#spec")) review(model);
      else notice = "Extraction ready. Open Add from npm to review.";
    } catch (error) {
      importing = { status: "idle" };
      if ($("#spec")) $("#status").textContent = error.message + " Check the package, version and network.";
    } finally {
      if ($("#extract")) $("#extract").disabled = false;
    }
  };
  spec.focus();
}
function review(model) {
  const meta = model.packages[0];
  const pkg = {
    ...meta.id,
    metadata: meta.extensions?.["grain.npm"] ?? {},
    entry: meta.exports[0]?.entry_point?.path ?? ".",
  };
  const status = $("#status");
  status.innerHTML =
    '<div class="pin"><b>' +
    esc(label(pkg)) +
    "</b><p>" +
    meta.symbols.length.toLocaleString() +
    " declarations · in memory" +
    (pkg.metadata.simplified ? " · simplified reader, links and overloads may be missing. Discard to retry." : "") +
    '</p><pre class="raw">' +
    highlight('const db = await sqlite("grain.sqlite")\nawait db.save(model)') +
    '</pre><div class="links"><button class="primary" id="saveModel">Save to SQLite</button><button id="discard">Discard</button></div></div>';
  $("#discard").onclick = () => {
    importing = { status: "idle" };
    status.textContent = "Discarded. SQLite unchanged.";
  };
  $("#saveModel").onclick = async () => {
    if (importing.status !== "review" || importing.model !== model) return;
    importing = { status: "saving" };
    $("#saveModel").disabled = true;
    $("#discard").disabled = true;
    $("#extract").disabled = true;
    try {
      const [alias] = await db.save(model);
      importing = { status: "idle" };
      openLibrary("local", alias);
      if (queryState.status === "idle") pick("Packages");
    } catch (e) {
      importing = { status: "review", model };
      if ($("#spec")) {
        review(model);
        $("#status").prepend(e.message + " ");
      }
    } finally {
      if ($("#extract")) $("#extract").disabled = false;
    }
  };
  status.scrollIntoView({ block: "nearest" });
}
library.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.view) openLibrary(b.dataset.view);
  if (b.dataset.alias) openLibrary("local", b.dataset.alias);
});
$("#browse").onclick = $("#packages").onclick = () => openLibrary();
async function start() {
  db = await sqlite("grain.sqlite");
  if (libraryState.packages.some((p) => p.alias === "djs")) run();
  else if (libraryState.packages.length) {
    pick("Packages");
  } else welcome();
}
start().catch((e) => {
  output.textContent = e.message;
});
