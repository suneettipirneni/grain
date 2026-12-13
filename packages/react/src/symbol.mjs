import { resolveDocumentation } from "./documentation.mjs";
import { linkTo, withLinks } from "./references.mjs";

export function resolveType(crawler, expression, hrefFor) {
  return withLinks(crawler.resolveType(expression), hrefFor);
}

export function resolveSignature(crawler, signature, hrefFor) {
  const type = expression => expression && resolveType(crawler, expression, hrefFor);
  return {
    signature,
    text: signature.text,
    excerpt: withLinks(crawler.resolveSignature(signature), hrefFor),
    parameters: (signature.parameters ?? []).map(parameter => ({ parameter, type: type(parameter.type) })),
    result: type(signature.result_type),
    declaredType: type(signature.declared_type),
    heritage: (signature.heritage ?? []).map(entry => ({ entry, type: type(entry.type) })),
    generics: (signature.generics ?? []).map(parameter => ({
      parameter,
      binding: parameter.binding && crawler.symbol(parameter.binding),
      bounds: (parameter.bounds ?? []).map(type),
      defaultType: type(parameter.default),
    })),
    constraints: (signature.constraints ?? []).map(type),
    references: (signature.references ?? []).map(reference => linkTo(reference, crawler.resolve(reference), hrefFor)),
  };
}

export function resolveSymbol(crawler, id, hrefFor) {
  const symbol = id && crawler.symbol(id);
  if (!symbol) return undefined;
  return {
    symbol,
    exports: crawler.exportsOf(id),
    signature: resolveSignature(crawler, symbol.signature, hrefFor),
    documentation: resolveDocumentation(crawler, symbol.documentation, hrefFor),
    inheritedMembers: crawler.inheritedMembers(id).map(({ member, symbol }) => ({
      member,
      declaration: linkTo(member.target, symbol, hrefFor),
      signature: member.signature && resolveSignature(crawler, member.signature, hrefFor),
    })),
    events: crawler.events(id).map(({ event, symbol }) => ({
      event,
      declaration: event.target && linkTo(event.target, symbol, hrefFor),
      parameters: (event.parameters ?? []).map(parameter => ({
        parameter,
        type: parameter.type && resolveType(crawler, parameter.type, hrefFor),
      })),
    })),
    relations: (symbol.relations ?? []).map(relation => ({
      relation, target: linkTo(relation.target, crawler.resolve(relation.target), hrefFor),
    })),
  };
}
