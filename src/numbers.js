// Phone-number parsing, normalization and generation helpers.
// Every parser returns { numbers, contacts, invalid } where contacts is an
// array of { number, name } (name may be "" when none was provided).
const config = require('../config');

const isValid = (n) => n.length >= 8 && n.length <= 15; // digits incl. country code

/**
 * Normalize a raw phone string into WhatsApp's "country code + number" digits.
 * - strips everything except digits
 * - if it starts with a leading 0 and a default country code is set, the 0 is
 *   replaced by that country code (e.g. 01746048080 -> 8801746048080)
 */
function normalize(raw, countryCode = config.defaultCountryCode) {
  if (raw == null) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (countryCode && digits.startsWith('0')) {
    digits = countryCode + digits.replace(/^0+/, '');
  }
  return digits;
}

// Shared collector: dedupes by number, keeps the first non-empty name / id seen.
function makeCollector(countryCode) {
  const contacts = [];
  const invalid = [];
  const index = new Map(); // number -> contacts[] position
  return {
    push(rawNumber, name, membershipId) {
      const n = normalize(rawNumber, countryCode);
      if (!isValid(n)) {
        if (String(rawNumber || '').trim()) invalid.push(String(rawNumber));
        return;
      }
      const cleanName = String(name || '').trim();
      const cleanId = String(membershipId || '').trim();
      if (index.has(n)) {
        const c = contacts[index.get(n)];
        if (!c.name && cleanName) c.name = cleanName; // fill in a missing name
        if (!c.membershipId && cleanId) c.membershipId = cleanId; // fill missing id
      } else {
        index.set(n, contacts.length);
        contacts.push({ number: n, name: cleanName, membershipId: cleanId });
      }
    },
    result() {
      return { numbers: contacts.map((c) => c.number), contacts, invalid };
    },
  };
}

/**
 * Parse pasted text. One contact per line as "number, name" (name optional).
 * Membership IDs are NOT set here — they are managed inside phonebooks.
 */
function parseText(text, countryCode = config.defaultCountryCode) {
  const col = makeCollector(countryCode);
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    if (/[,;|\t]/.test(line)) {
      const parts = line.split(/[,;|\t]+/).map((s) => s.trim()).filter(Boolean);
      const numParts = parts.filter((p) => isValid(normalize(p, countryCode)));
      if (numParts.length === 1) {
        const name = parts.filter((p) => p !== numParts[0]).join(' ');
        col.push(numParts[0], name);
      } else {
        parts.forEach((p) => col.push(p)); // a list of numbers (or none)
      }
    } else {
      const tokens = line.split(/\s+/);
      const allNumbers = tokens.every((t) => isValid(normalize(t, countryCode)));
      if (allNumbers) tokens.forEach((t) => col.push(t));
      else col.push(tokens[0], tokens.slice(1).join(' ')); // "number name..."
    }
  }
  return col.result();
}

/**
 * Parse rows from a CSV/XLSX sheet (array of arrays). In each row the cell that
 * looks like a phone number is the number; the first other non-numeric text
 * cell is used as the name.
 */
function parseRows(rows, countryCode = config.defaultCountryCode) {
  const col = makeCollector(countryCode);
  for (const row of rows) {
    if (!Array.isArray(row)) {
      col.push(row);
      continue;
    }
    const cells = row.map((c) => (c == null ? '' : String(c).trim()));
    const numIdx = cells.findIndex((c) => isValid(normalize(c, countryCode)));
    if (numIdx === -1) {
      cells.forEach((c) => c && col.push(c));
      continue;
    }
    // First non-number text cell is the name. (Membership IDs live in phonebooks.)
    let name = '';
    for (let i = 0; i < cells.length; i++) {
      if (i === numIdx || !cells[i]) continue;
      if (isValid(normalize(cells[i], countryCode))) continue; // another number
      name = cells[i];
      break;
    }
    col.push(cells[numIdx], name);
  }
  return col.result();
}

/**
 * Generate a serial sequence of numbers (no names).
 * start "01746048080", count 20 -> increments, keeping length (zero-padded).
 */
function generateSerial(start, count, step = 1, countryCode = config.defaultCountryCode) {
  const digits = String(start).replace(/\D/g, '');
  if (!digits) return { numbers: [], contacts: [], invalid: [start] };
  const width = digits.length;
  const base = BigInt(digits);
  const col = makeCollector(countryCode);
  for (let i = 0; i < count; i++) {
    let s = (base + BigInt(i * step)).toString();
    if (s.length < width) s = s.padStart(width, '0');
    col.push(s);
  }
  return col.result();
}

module.exports = { normalize, parseText, parseRows, generateSerial, isValid };
