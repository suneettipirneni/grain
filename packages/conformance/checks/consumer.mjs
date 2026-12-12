import assert from "node:assert/strict";
import { createCrawler } from "@graindocs/crawler";
import { parseApiModel } from "@graindocs/model";

export const checks = {
  "consumer-parse": env => {
    env.combined();
    const model = parseApiModel(env.read("combined.json"));
    assert.equal(model.packages.length, 2);
    assert.throws(() => parseApiModel({ ...model, format_version: 2 }), /Unsupported Grain format/);
    const malformed = structuredClone(model);
    malformed.packages[0].symbols[0].signature = undefined;
    assert.throws(() => parseApiModel(malformed), /Invalid symbol/);
  },
  "consumer-crawl": env => {
    const crawler = createCrawler(env.combined());
    const coordinate = "cargo:grain-fixture@1.2.3";
    const [publicAlias] = crawler.lookup(coordinate, ["Public"]);
    assert.equal(publicAlias.symbol.name, "Inner");
    assert.equal(crawler.exportsOf(publicAlias.symbol.id)[0].export.path[0], "Public");
    assert.ok(crawler.children(coordinate, ["Public"]).some(item => item.symbol?.name === "into_inner"));
    const [make] = crawler.lookup(coordinate, ["make"]);
    const link = make.symbol.documentation.links.find(link => link.label === "the JavaScript widget");
    assert.equal(crawler.resolve(link.reference).name, "Widget");
    assert.equal(crawler.lookup("npm:@grain/widget@2.3.4", ["make"]).length, 2);
    assert.equal(crawler.lookup(coordinate, ["preview"]).length, 0);
    assert.equal(crawler.lookup(coordinate, ["preview"], { minimumRelease: "beta" }).length, 1);
    assert.ok([...crawler.walk(coordinate)].length > 1);
  },
};
