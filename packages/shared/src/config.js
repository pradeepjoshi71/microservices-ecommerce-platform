import { z } from "zod";

export function loadConfig(schema, source = process.env) {
  return schema.parse(source);
}

export { z };
