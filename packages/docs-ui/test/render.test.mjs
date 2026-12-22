import test from "node:test";
import { checkRendering } from "./render.mjs";
test("compose Grain JSON primitives in server-rendered HTML without a router", checkRendering);
