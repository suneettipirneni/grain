export default function parseListeners({ model, options }) {
  const tag = options.tag ?? "listener";
  for (const pkg of model.packages) {
    for (const symbol of pkg.symbols) {
      const docs = symbol.documentation.authored ?? symbol.documentation;
      for (const section of docs.sections ?? []) {
        if (section.kind !== tag) continue;
        const [name, parameter, spelling, extra] = section.markdown.trim().split(/\s+/);
        if (!name || !parameter || !spelling || extra) {
          throw new Error(`Expected @${tag} eventName parameterName TypeName on ${symbol.id}`);
        }
        symbol.events ??= [];
        if (symbol.events.some(event => event.name === name)) continue;
        symbol.events.push({
          name,
          parameters: [{
            name: parameter,
            type_text: spelling,
            type: {
              text: spelling,
              references: [{
                spelling,
                span: [0, Buffer.byteLength(spelling)],
                reference: { path: spelling.split(".") },
              }],
            },
          }],
        });
      }
    }
  }
  return model;
}
