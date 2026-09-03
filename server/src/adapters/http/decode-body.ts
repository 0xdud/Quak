/**
 * Real RO/EU sources are inconsistent about charset: some declare it in
 * `Content-Type`, some only in the XML declaration, plenty just assume UTF-8
 * and are wrong. `bursa.ro`'s actual feeds (`titluri-bursa.xml`,
 * `piata-capital-bursa.xml`) are `iso-8859-2` with no `charset` param on
 * `Content-Type` at all (confirmed 2026-08-30) — decoding those as UTF-8
 * doesn't fail, it silently mangles every Romanian diacritic (`ªeful` instead
 * of `Șeful`), which is worse than an error because nothing flags it.
 */
export function decodeBody(buffer: Buffer, contentType: string | undefined): string {
  const charset = charsetFromContentType(contentType) ?? charsetFromXmlDeclaration(buffer) ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    // Unrecognized/unsupported label (ICU data gap, typo in the source's own
    // declaration) — fall back to UTF-8 rather than failing the whole fetch
    // over a decoding nicety.
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function charsetFromContentType(contentType: string | undefined): string | null {
  const match = contentType?.match(/charset=([^;]+)/i);
  return match ? match[1].trim().toLowerCase() : null;
}

function charsetFromXmlDeclaration(buffer: Buffer): string | null {
  // The XML declaration itself is always ASCII-compatible, regardless of the
  // document's real encoding, so a latin1 decode of a short prefix is safe
  // to sniff with even before we know the true charset.
  const prefix = buffer.subarray(0, 200).toString('latin1');
  const match = prefix.match(/<\?xml[^>]*encoding=["']([^"']+)["']/i);
  return match ? match[1].trim().toLowerCase() : null;
}
