// node prototypes/memory/heapdiff.mjs <a.heapsnapshot> <b.heapsnapshot>: which kinds of object grew.
import { readFileSync } from "node:fs";

function sizes(path) {
  const { snapshot, nodes, strings } = JSON.parse(readFileSync(path, "utf8"));
  const { node_fields: fields, node_types: types } = snapshot.meta;
  const at = (name) => fields.indexOf(name);
  const [type, name, size] = [at("type"), at("name"), at("self_size")];
  const by = new Map();
  for (let i = 0; i < nodes.length; i += fields.length) {
    const kind = types[type][nodes[i + type]];
    const key = /string|number|bigint/.test(kind) ? kind : `${kind} ${strings[nodes[i + name]].slice(0, 80)}`;
    const sum = by.get(key) ?? { n: 0, bytes: 0 };
    sum.n += 1; sum.bytes += nodes[i + size];
    by.set(key, sum);
  }
  return by;
}
const [a, b] = process.argv.slice(2).map(sizes);
const total = (by) => Math.round([...by.values()].reduce((sum, { bytes }) => sum + bytes, 0) / 104857.6) / 10;
console.log(`heap snapshots: ${total(a)} MB -> ${total(b)} MB`);
const grown = [...b].map(([key, now]) => ({ key, n: now.n - (a.get(key)?.n ?? 0), kb: Math.round((now.bytes - (a.get(key)?.bytes ?? 0)) / 1024) }));
for (const { key, n, kb } of grown.sort((x, y) => y.kb - x.kb).slice(0, 25)) console.log(`grew ${kb} KB, ${n} more: ${key}`);
