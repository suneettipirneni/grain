import assert from "node:assert/strict";
import test from "node:test";
import { exampleCopyText } from "../../../packages/docs-ui/src/lib/example-copy.ts";

test("copies NumPy console input and preserves continuation indentation", () => {
  const transcript = [
    ">>> import numpy as np",
    ">>> a = np.array([",
    "...     2, 5, 1])",
    ">>> a",
    "array([2, 5, 1])",
    "",
    ">>> np.argmax(a)",
    "1",
    "",
  ].join("\n");
  const expected = "import numpy as np\na = np.array([\n    2, 5, 1])\na\n\nnp.argmax(a)";
  assert.equal(exampleCopyText(transcript, "python"), expected);
  assert.equal(exampleCopyText(transcript.replaceAll("\n", "\r\n"), "pycon"), expected);
});

test("copies ordinary source verbatim, including prompt text inside strings", () => {
  const source = 'def example():\n    """\n>>> example()\n    """\n';
  assert.equal(exampleCopyText(source, "py"), source);
  assert.equal(exampleCopyText(">>> 3\n3", "text"), ">>> 3\n3");
});
