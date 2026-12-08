#!/usr/bin/env node
// Minimal TypeScript type eraser for the few constructs used by the patch's
// new files (strict-offer.ts, test-strict-offer.ts). It exists only because
// this host has no TypeScript compiler; it is NOT a substitute for `tsc`.
// Usage: node strip-types.mjs <file.ts>  ->  CommonJS JavaScript on stdout.
import {readFileSync} from 'node:fs';

const source = readFileSync(process.argv[2], 'utf8');

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if ('<([{'.includes(ch)) depth++;
    if ('>)]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function stripParam(param) {
  const eq = (() => {
    let depth = 0;
    for (let i = 0; i < param.length; i++) {
      const ch = param[i];
      if ('<([{'.includes(ch)) depth++;
      if ('>)]}'.includes(ch)) depth--;
      if (ch === '=' && depth === 0) return i;
    }
    return -1;
  })();
  const left = eq === -1 ? param : param.slice(0, eq);
  const right = eq === -1 ? '' : param.slice(eq);
  return left.replace(/\s*:[\s\S]*$/, '').replace(/\?\s*$/, '') + (right ? ' ' + right.trim() : '');
}

let out = source;

// Type-only declarations and imports.
out = out.replace(/^export type [\s\S]*?^\};\n/gm, '');
out = out.replace(/^type \w+ = [^\n]*;\n/gm, '');
out = out.replace(/^import \{StrictOffer\} from '[^']+';\n/m, '');
out = out.replace(
  /^import \* as (\w+) from '([^']+)';/m,
  "const $1 = require('$2');"
);
out = out.replace(
  /^import \{([^}]+)\} from '([^']+)';/m,
  "const {$1} = require('$2');"
);

// Function signatures: strip parameter and return types.
let result = '';
let i = 0;
const fnRe = /\bfunction (\w+)\(/g;
let match;
while ((match = fnRe.exec(out))) {
  const open = match.index + match[0].length - 1;
  let depth = 0;
  let close = open;
  for (let j = open; j < out.length; j++) {
    if (out[j] === '(') depth++;
    if (out[j] === ')') {
      depth--;
      if (depth === 0) {
        close = j;
        break;
      }
    }
  }
  const params = splitTopLevel(out.slice(open + 1, close)).map(stripParam);
  const bodyStart = out.indexOf('{', close);
  const between = out.slice(close + 1, bodyStart);
  if (!/^\s*(:[^{]*)?$/.test(between) && !between.includes('is ')) {
    throw new Error('unexpected signature tail: ' + between);
  }
  result += out.slice(i, open + 1) + params.join(', ').trim() + ') ';
  i = bodyStart;
}
result += out.slice(i);
out = result;

// Variable annotations, generics on constructors, casts.
out = out.replace(/\b(const|let) (\w+): [^=\n]+ = /g, '$1 $2 = ');
out = out.replace(/new Set<[^>]+>\(/g, 'new Set(');
out = out.replace(/ as (object|Json)\b/g, '');
out = out.replace(/\(([\w.]+)\) as (object|Json)/g, '($1)');

// exports
const exported = [...out.matchAll(/^export function (\w+)/gm)].map(m => m[1]);
out = out.replace(/^export function/gm, 'function');
out += '\n' + exported.map(n => `exports.${n} = ${n};`).join('\n') + '\n';
process.stdout.write(out);
