const mapSections = [
  [
    "01",
    "Sources",
    "Which release?",
    "Pin each input once.",
    "Call extract with an explicit source. npm resolves the release, downloads declarations and returns a model in memory. Nothing is stored until you choose to save it.",
    "The demo uses discord.js 14.28.1 at . and discord-api-types 0.38.63 at ./v10. Additional languages should preserve their native details alongside shared export and declaration fields.",
    "Extract",
    "Packages",
  ],
  [
    "02",
    "SQLite",
    "What gets saved?",
    "Save each package once.",
    "Call db.save(model) to store a release. A named snapshot pins a set of stored packages. Multiple snapshots can share one release. Removing a snapshot releases its pins and keeps the data until you remove it.",
    "The browser keeps a SQLite file in IndexedDB. Store the bundled examples or extract another package, then search across saved declarations. An AQL query never starts a download.",
    "Store",
    "Index only",
  ],
  [
    "03",
    "AQL",
    "Which fields?",
    "Let the selection describe the result.",
    "Write a typed object in TypeScript. Each nested selection adds the fields the caller needs. AQL compiles relationships into joins and preserves multiple bindings and overloads. A component decides what they mean for a reader.",
    "The demo compiles one relationship, exports to declarations, into existing AQL. SQLite projects signature text directly. Expand and Simplify use the linked declarations and the WASM package on demand.",
    "Query",
    "Signature text",
  ],
  [
    "04",
    "Application",
    "Who renders it?",
    "Reuse one query from loader to component.",
    "The route awaits the exact export to decide whether to return a 404. React reads the same cached result through Suspense. A collapsed sidebar needs no data. Open it to request a page of names and kinds.",
    "Try Client.on. Two public bindings share the path. One has two overloads. The consumer can offer both choices without guessing from formatted source.",
    "React",
    "Client.on",
  ],
  [
    "05",
    "Release checks",
    "What changed?",
    "Check the links a team actually wrote.",
    "Extract references from guides and examples. Run the same public-path selections against a candidate and the published snapshot. Report missing or ambiguous targets at the authored file and line.",
    "The playground demonstrates a missing Client.signIn. The grain-check CLI checks literal guide links against saved releases. Compatibility decisions still belong to the maintainer.",
    "Check",
    "Client.signIn",
  ],
];
let mapIndex = 2;
const mapView = $("#mapView");
function paintMap() {
  const [number, name, question, heading, p1, p2, stepName, sample] = mapSections[mapIndex];
  mapView.innerHTML =
    '<div class="mapIntro"><div class="eyebrow">Grain · product map</div><h2>A queryable API for every release.</h2><p>Library maintainers publish a snapshot once. Documentation, guides and release checks read the same versioned data.</p></div><div class="flow">' +
    mapSections
      .map(
        ([n, t, q], i) =>
          '<button data-map="' +
          i +
          '" aria-pressed="' +
          (i === mapIndex) +
          '"><small>' +
          n +
          "</small><b>" +
          t +
          "</b><span>" +
          q +
          "</span></button>",
      )
      .join("") +
    '</div><div class="mapDetail"><div><h3>' +
    heading +
    "</h3><p>" +
    p1 +
    '</p><div class="links"><button data-open="' +
    pages.findIndex((p) => p[0] === stepName) +
    '">View ' +
    stepName +
    " " +
    icons["arrow-right"] +
    '</button><button data-try="' +
    sample +
    '">Try ' +
    sample +
    " " +
    icons["arrow-right"] +
    '</button></div></div><aside><div class="eyebrow">In discord.js</div><p>' +
    p2 +
    '</p></aside></div><p class="foot">In the browser · SQLite, AQL and type views. In your app · Routing, React and release checks.</p>';
}
function showMap(enabled) {
  if (dialog.open) dialog.close();
  mapView.hidden = !enabled;
  $("main").hidden = enabled;
  $("#copy").hidden = $("#files").hidden = enabled;
  $("#map").textContent = enabled ? "Open playground" : "Product map";
  if (enabled) paintMap();
  else size();
  window.scrollTo(0, 0);
}
$("#map").onclick = () => (location.hash = mapView.hidden ? "map" : "playground");
window.onhashchange = () => showMap(location.hash === "#map");
mapView.onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.map) {
    mapIndex = Number(b.dataset.map);
    paintMap();
    mapView.querySelector("[aria-pressed=true]").focus({ preventScroll: true });
    return;
  }
  location.hash = "playground";
  showMap(false);
  if (b.dataset.try) pick(b.dataset.try);
  else step(Number(b.dataset.open));
};
showMap(location.hash === "#map");
