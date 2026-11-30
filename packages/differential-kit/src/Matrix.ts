import * as A from "effect/Array";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { CandidateInput, InputDeclaration, InputVector, ReachabilityEvidence } from "./Differential.model.js";
import type { DifferentialKit } from "./Differential.service.js";

const isDeclaration = S.is(InputDeclaration);
const isEvidence = S.is(ReachabilityEvidence);

const replaceAt = (input: unknown, path: ReadonlyArray<string>, replacement: unknown, omit: boolean): unknown => {
  const [key, ...rest] = path;
  if (key === undefined) {
    return replacement;
  }
  if (typeof input !== "object" || input === null || A.isArray(input)) {
    throw new Error(`Input matrix path is missing or is not a record: ${key}`);
  }
  const selected = Object.getOwnPropertyDescriptor(input, key);
  if (selected === undefined) {
    throw new Error(`Input matrix path is missing or is not a record: ${key}`);
  }
  const prototype: object | null = Object.getPrototypeOf(input);
  const copy: object = Object.create(prototype);
  for (const property of Reflect.ownKeys(input)) {
    if (property === key) {
      if (omit && rest.length === 0) continue;
      Object.defineProperty(copy, key, {
        value: rest.length === 0 ? replacement : replaceAt(Reflect.get(input, key), rest, replacement, omit),
        writable: selected.writable ?? true,
        enumerable: selected.enumerable === true,
        configurable: selected.configurable === true,
      });
    } else {
      const descriptor = Object.getOwnPropertyDescriptor(input, property);
      if (descriptor !== undefined) Object.defineProperty(copy, property, descriptor);
    }
  }
  return copy;
};

export const matrix: typeof DifferentialKit.Service.matrix = (declaration) => {
  if (!isDeclaration(declaration)) {
    throw new Error("Invalid matrix declaration");
  }
  const { kind, path = [], valid, boundaryLengths = [], classify } = declaration;
  const candidates = [CandidateInput.make({ id: "valid", input: valid })];
  const add = (id: string, value: unknown, omit = false) => {
    candidates.push(CandidateInput.make({ id, input: replaceAt(valid, path, value, omit) }));
  };
  add("null", null);
  add("explicit-undefined", undefined);
  if (path.length > 0) {
    add("omitted-key", undefined, true);
  }
  if (kind !== "string") {
    add("wrong-string", "wrong kind");
  }
  if (kind !== "number") {
    add("wrong-number", 1);
  }
  if (kind !== "boolean") {
    add("wrong-boolean", false);
  }
  add("empty-string", "");
  add("empty-array", []);
  add("empty-object", {});
  add("nan", Number.NaN);
  add("positive-infinity", Number.POSITIVE_INFINITY);
  add("negative-infinity", Number.NEGATIVE_INFINITY);
  add("negative-zero", -0);
  add("array", [null, 1]);
  add("nested", { nested: { items: [null, 1] } });
  for (const length of boundaryLengths) {
    add(`string-length-${length}`, Str.repeat(length)("x"));
    add(
      `array-length-${length}`,
      Array.from({ length }, () => "x")
    );
  }
  return A.map(candidates, ({ id, input }): InputVector => {
    const evidence = classify(id, input);
    if (!isEvidence(evidence)) {
      throw new Error(`Missing reachability evidence for ${id}`);
    }
    return InputVector.make({ id, input, ...evidence });
  });
};
