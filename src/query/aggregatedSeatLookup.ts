import type {
  AggregatedFloorZoneSpec,
  AggregatedSectionBlockSpec,
  Seat,
  VenueDefinition,
  VenueSeatAggregationSpec,
} from '../venues/types';

export interface AggregatedSeatMappingInfo {
  readonly queriedLabel: string;
  readonly realSection: string;
  readonly realRow: string | null;
  readonly realSeatNumber: number | null;
  readonly downscaleRatio: number;
  readonly note?: string;
}

export type AggregatedLookupResult =
  | {
      readonly status: 'found';
      readonly seat: Seat;
      readonly mapping: AggregatedSeatMappingInfo;
    }
  | {
      readonly status: 'not-found';
      readonly reason: string;
      readonly closestSeat: Seat | null;
    };

interface ParsedRowSeatTail {
  readonly rowToken: string | null;
  readonly rowIsNumeric: boolean;
  readonly seatNumber: number | null;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function compareModeledRowOrder(a: string, b: string): number {
  const ua = a.toUpperCase();
  const ub = b.toUpperCase();
  if (ua.length !== ub.length) return ua.length - ub.length;
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/**
 * Parses the optional row & seat portion after a numbered section or floor block
 * (supports lettered rows like "Row M Seat 15", "M15", "R-15", "S-15", "AA-24"
 * and numeric rows like "Row 12 Seat 8", "R12 S8", "12-8", "12 8").
 * Preserves negative integers so callers reject them explicitly as out-of-range.
 */
function parseRowSeatTail(rawTail: string): ParsedRowSeatTail | null {
  const tail = rawTail
    .trim()
    .replace(/^(?:[,/:\s]+|-(?=\s*[a-z]))+/i, '')
    .replace(/[\s,]+/g, ' ')
    .trim();
  if (!tail) {
    return { rowToken: null, rowIsNumeric: false, seatNumber: null };
  }

  // 1a. Explicit "row <alpha> [seat|s|#] <N>" (e.g. "Row M Seat 15", "Row M S15", "Row M Seat-15", "Row M15", "Row AA-24")
  const explicitAlphaBoth = tail.match(
    /^row(?:\s*[:.]\s*|\s+|-(?=[a-z]))([a-z]{1,3})(?:(?:-(?=\d)|\s+-\s+|\s*[/]\s*|\s+)(?:(?:seat(?:\s*[:.]\s*|-(?=\d)|\s+)|no\.?\s*|#\s*|s(?:\s*[:.]\s*|-(?=\d)|\s*)))?|\s*)(-?\d+)$/i,
  );
  if (explicitAlphaBoth) {
    return {
      rowToken: explicitAlphaBoth[1]!.toUpperCase(),
      rowIsNumeric: false,
      seatNumber: Number.parseInt(explicitAlphaBoth[2]!, 10),
    };
  }

  // 1b. Explicit "row <num> [sep] [seat|s|#] <N>" (separator required so "Row 15" never splits into Row 1 Seat 5)
  const explicitNumBoth = tail.match(
    /^row(?:\s*[:.]\s*|\s+|-(?=\d))(-?\d+)(?:-(?=\d)|\s+-\s+|\s*[/]\s*|\s+)(?:(?:seat(?:\s*[:.]\s*|-(?=\d)|\s+)|no\.?\s*|#\s*|s(?:\s*[:.]\s*|-(?=\d)|\s*)))?(-?\d+)$/i,
  );
  if (explicitNumBoth) {
    return {
      rowToken: explicitNumBoth[1]!,
      rowIsNumeric: true,
      seatNumber: Number.parseInt(explicitNumBoth[2]!, 10),
    };
  }

  // 2. Paired shorthand "R<R> S<N>" / "R<R> Seat <N>" (requires explicit seat marker so bare "R15"/"R-15" stay Row R Seat 15)
  const pairedRS = tail.match(
    /^r(?:\s*[:.]\s*|-(?=[a-z\d])|\s*)([a-z]{1,3}|-?\d+)(?:\s+-\s+|\s*[/]\s*|\s+)(?:seat(?:\s*[:.]\s*|-(?=\d)|\s+)|no\.?\s*|#\s*|s(?:\s*[:.]\s*|-(?=\d)|\s*))(-?\d+)$/i,
  );
  if (pairedRS) {
    const r = pairedRS[1]!.toUpperCase();
    return {
      rowToken: r,
      rowIsNumeric: /^-?\d+$/.test(r),
      seatNumber: Number.parseInt(pairedRS[2]!, 10),
    };
  }

  // 3. Explicit "row <R>" (or "r:<R>" / "r.<R>") only — never hijacks "R15" or "R-15"
  const explicitRowOnly = tail.match(
    /^(?:row(?:\s*[:.]\s*|\s+|-(?=[a-z\d]))|r\s*[:.]+\s*)([a-z]{1,3}|-?\d+)$/i,
  );
  if (explicitRowOnly) {
    const r = explicitRowOnly[1]!.toUpperCase();
    return {
      rowToken: r,
      rowIsNumeric: /^-?\d+$/.test(r),
      seatNumber: null,
    };
  }

  // 4. Explicit "seat <N>" / "#<N>" / "s:<N>" without row — never hijacks "S15" or "S-15" (Row S Seat 15)
  const seatOnly = tail.match(
    /^(?:seat(?:\s*[:.]\s*|-(?=\d)|\s+)|#\s*|s\s*[:.]+\s*)(-?\d+)$/i,
  );
  if (seatOnly) {
    return {
      rowToken: null,
      rowIsNumeric: false,
      seatNumber: Number.parseInt(seatOnly[1]!, 10),
    };
  }

  // 5. Compact alpha row + seat number ("M15", "R15", "R-15", "S15", "S-15", "M S15", "AA24", "M 15", "M seat 15")
  const alphaRowSeat = tail.match(
    /^([a-z]{1,2})(?:(?:-(?=\d)|\s+-\s+|\s*[/]\s*|\s+)(?:(?:seat(?:\s*[:.]\s*|-(?=\d)|\s+)|#\s*|s(?:\s*[:.]\s*|-(?=\d)|\s*)))?|\s*)(-?\d+)$/i,
  );
  if (alphaRowSeat) {
    return {
      rowToken: alphaRowSeat[1]!.toUpperCase(),
      rowIsNumeric: false,
      seatNumber: Number.parseInt(alphaRowSeat[2]!, 10),
    };
  }

  // 6. Bare alpha row only ("M", "R", "S", "AA")
  const alphaRowOnly = tail.match(/^([a-z]{1,2})$/i);
  if (alphaRowOnly) {
    return {
      rowToken: alphaRowOnly[1]!.toUpperCase(),
      rowIsNumeric: false,
      seatNumber: null,
    };
  }

  // 7. Numeric row + seat ("12 8", "12-8", "12 seat 8", "12 S-8", "12/8")
  const numRowSeat = tail.match(
    /^(-?\d+)(?:-(?=\d)|\s+-\s+|\s*[/]\s*|\s+)(?:(?:seat(?:\s*[:.]\s*|-(?=\d)|\s+)|#\s*|s(?:\s*[:.]\s*|-(?=\d)|\s*)))?(-?\d+)$/i,
  );
  if (numRowSeat) {
    return {
      rowToken: numRowSeat[1]!,
      rowIsNumeric: true,
      seatNumber: Number.parseInt(numRowSeat[2]!, 10),
    };
  }

  return null;
}

function resolveRowDepth01(
  rowToken: string | null,
  rowIsNumeric: boolean,
  rowOrder: readonly string[],
  numericRowRange?: { readonly min: number; readonly max: number },
): { ok: true; depth01: number; displayRow: string | null } | { ok: false; validRangeText: string } {
  if (rowToken === null) {
    return { ok: true, depth01: 0.45, displayRow: null };
  }

  if (rowIsNumeric) {
    const n = Number.parseInt(rowToken, 10);
    if (numericRowRange) {
      if (n < numericRowRange.min || n > numericRowRange.max) {
        return {
          ok: false,
          validRangeText: `Rows ${numericRowRange.min}–${numericRowRange.max} (or ${rowOrder[0]}–${rowOrder[rowOrder.length - 1]})`,
        };
      }
      const span = Math.max(1, numericRowRange.max - numericRowRange.min);
      return {
        ok: true,
        depth01: clamp01((n - numericRowRange.min) / span),
        displayRow: String(n),
      };
    }
    // Fallback numeric mapping onto rowOrder index if numericRowRange omitted
    if (n < 1 || n > rowOrder.length) {
      return {
        ok: false,
        validRangeText: `Rows ${rowOrder[0]}–${rowOrder[rowOrder.length - 1]}`,
      };
    }
    return {
      ok: true,
      depth01: rowOrder.length > 1 ? (n - 1) / (rowOrder.length - 1) : 0,
      displayRow: String(n),
    };
  }

  const targetUpper = rowToken.toUpperCase();
  const idx = rowOrder.findIndex((r) => r.toUpperCase() === targetUpper);
  if (idx < 0) {
    const numSuffix = numericRowRange
      ? ` or ${numericRowRange.min}–${numericRowRange.max}`
      : '';
    return {
      ok: false,
      validRangeText: `Rows ${rowOrder[0]}–${rowOrder[rowOrder.length - 1]}${numSuffix}`,
    };
  }
  return {
    ok: true,
    depth01: rowOrder.length > 1 ? idx / (rowOrder.length - 1) : 0,
    displayRow: targetUpper,
  };
}

function summarizeValidSectionRanges(spec: VenueSeatAggregationSpec): string {
  // Merge contiguous numeric section ranges for clean error guidance
  const sorted = [...spec.numberedSections].sort(
    (a, b) => a.sectionStart - b.sectionStart,
  );
  const merged: Array<{ start: number; end: number }> = [];
  for (const b of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && b.sectionStart <= prev.end + 1) {
      prev.end = Math.max(prev.end, b.sectionEnd);
    } else {
      merged.push({ start: b.sectionStart, end: b.sectionEnd });
    }
  }
  return merged.map((r) => (r.start === r.end ? `${r.start}` : `${r.start}–${r.end}`)).join(', ');
}

function pickModeledSeatInSection(
  venue: VenueDefinition,
  block: AggregatedSectionBlockSpec,
  uAlong01: number,
  vDepth01: number,
): Seat | null {
  const secSeats = venue.seats.filter(
    (s) =>
      s.tierId === block.targetTierId &&
      s.sectionId === block.targetSectionId,
  );
  if (secSeats.length === 0) return null;

  const byRow = new Map<string, Seat[]>();
  for (const s of secSeats) {
    let arr = byRow.get(s.row);
    if (!arr) {
      arr = [];
      byRow.set(s.row, arr);
    }
    arr.push(s);
  }
  const orderedRows = [...byRow.keys()].sort(compareModeledRowOrder);
  const rowIdx = Math.min(
    orderedRows.length - 1,
    Math.max(0, Math.round(clamp01(vDepth01) * (orderedRows.length - 1))),
  );
  const rowSeats = [...byRow.get(orderedRows[rowIdx]!)!].sort(
    (a, b) => a.number - b.number,
  );
  const seatIdx = Math.min(
    rowSeats.length - 1,
    Math.max(0, Math.floor(clamp01(uAlong01) * rowSeats.length)),
  );
  return rowSeats[seatIdx] ?? null;
}

function pickModeledSeatInFloorZone(
  venue: VenueDefinition,
  zone: AggregatedFloorZoneSpec,
  uLocal01: number,
  vLocal01: number,
): Seat | null {
  const floorSeats = venue.seats.filter((s) => s.tierId === zone.targetTierId);
  if (floorSeats.length === 0) return null;

  const byRow = new Map<string, Seat[]>();
  for (const s of floorSeats) {
    let arr = byRow.get(s.row);
    if (!arr) {
      arr = [];
      byRow.set(s.row, arr);
    }
    arr.push(s);
  }
  // Sort rows front-to-back by average Z
  const orderedRows = [...byRow.entries()]
    .map(([row, arr]) => ({
      row,
      seats: [...arr].sort((a, b) => a.position.x - b.position.x),
      avgZ: arr.reduce((sum, s) => sum + s.position.z, 0) / arr.length,
    }))
    .sort((a, b) => a.avgZ - b.avgZ);

  const vGlobal = clamp01(
    zone.zSpan[0] + clamp01(vLocal01) * (zone.zSpan[1] - zone.zSpan[0]),
  );
  const rowIdx = Math.min(
    orderedRows.length - 1,
    Math.max(0, Math.round(vGlobal * (orderedRows.length - 1))),
  );
  const rowSeats = orderedRows[rowIdx]!.seats;

  const uGlobal = clamp01(
    zone.xSpan[0] + clamp01(uLocal01) * (zone.xSpan[1] - zone.xSpan[0]),
  );
  const seatIdx = Math.min(
    rowSeats.length - 1,
    Math.max(0, Math.floor(uGlobal * rowSeats.length)),
  );
  return rowSeats[seatIdx] ?? null;
}

function formatTicketLabel(
  realSection: string,
  realRow: string | null,
  realSeatNumber: number | null,
): string {
  const parts = [realSection];
  if (realRow !== null) parts.push(`Row ${realRow}`);
  if (realSeatNumber !== null) parts.push(`Seat ${realSeatNumber}`);
  return parts.join(' ');
}

function computeAlongCoordinate(
  block: AggregatedSectionBlockSpec,
  secNum: number,
  seatNum: number | null,
): number {
  const sectionCount = Math.max(1, block.sectionEnd - block.sectionStart + 1);
  const seatFrac =
    seatNum !== null
      ? clamp01((seatNum - 0.5) / Math.max(1, block.seatsPerSectionRow))
      : 0.5;
  const rawAlong = clamp01((secNum - block.sectionStart + seatFrac) / sectionCount);
  const directed = block.alongDirection === 1 ? rawAlong : 1 - rawAlong;
  const [sliceStart, sliceEnd] = block.targetSeatSlice ?? [0, 1];
  return clamp01(sliceStart + directed * (sliceEnd - sliceStart));
}

/**
 * Venue-agnostic exact-to-aggregated seat lookup for downsampled stadiums.
 * Maps real-world numbered sections (e.g. "Section 424 Row M Seat 15", "222 Row 15 Seat 12")
 * and floor blocks (e.g. "PB1 Row C Seat 5", "Pen A") deterministically onto the
 * physically corresponding aggregated seat in `venue.seats`.
 *
 * Returns `null` when the venue defines no aggregation spec or the query does not
 * reference an aggregated real-world section/zone (allowing standard seat resolution).
 */
export function resolveAggregatedSeatExpression(
  cleanedExpr: string,
  venue: VenueDefinition,
): AggregatedLookupResult | null {
  const agg = venue.seatLookupAggregation;
  if (!agg) return null;

  const trimmed = cleanedExpr.trim();
  if (!trimmed) return null;

  const downscaleRatio = Math.max(
    1,
    Math.round(agg.realWorldCapacity / Math.max(1, venue.capacity.total)),
  );

  // 1. Numbered section lookup:
  //    - Explicit: "Section 424 Row M Seat 15", "Sec 222 15-12", "Sec-424 M15", "Block 114 G8", "#626 Row U"
  //    - Bare 3-digit section (only accepted if in configured range): "424 M15", "222 Row 15 Seat 12", "424"
  //    - Preserves leading minus after whitespace ("Section -424") so negative sections fail explicitly.
  const explicitSecMatch = trimmed.match(
    /^(?:(?:section|sect|sec|block|blk)(?:\s*\.?\s+|\s*\.|-(?=\d))|#\s*)(-?\d{1,4})(?:$|(?:[\s,/.]+|-(?=[a-z\d]))(.*)$)/i,
  );
  const bareSecMatch =
    !explicitSecMatch
      ? trimmed.match(/^(\d{3})(?:$|(?:[\s,/]+|-(?=[a-z\d]))(.*)$)/i)
      : null;

  const secMatch = explicitSecMatch ?? bareSecMatch;
  if (secMatch) {
    const secNum = Number.parseInt(secMatch[1]!, 10);
    const tailStr = secMatch[2] ?? '';
    const block = agg.numberedSections.find(
      (b) => secNum >= b.sectionStart && secNum <= b.sectionEnd,
    );

    if (!block) {
      if (explicitSecMatch) {
        const validRanges = summarizeValidSectionRanges(agg);
        return {
          status: 'not-found',
          reason: `Section ${secNum} is not in ${venue.name} (valid sections: ${validRanges}).`,
          closestSeat:
            venue.seats.find((s) => s.id === venue.defaultSeatId) ??
            venue.seats[0] ??
            null,
        };
      }
      // Bare 3-digit number outside venue's numbered section ranges -> ignore cleanly
      return null;
    }

    const parsedTail = parseRowSeatTail(tailStr);
    if (!parsedTail) {
      if (explicitSecMatch) {
        const closest = pickModeledSeatInSection(
          venue,
          block,
          computeAlongCoordinate(block, secNum, null),
          0.45,
        );
        return {
          status: 'not-found',
          reason: `Could not parse row/seat "${tailStr.trim()}" for Section ${secNum} in ${venue.name}. Try e.g. "Section ${secNum} Row ${block.rowOrder[0]} Seat 10".`,
          closestSeat: closest,
        };
      }
      return null;
    }

    const rowRes = resolveRowDepth01(
      parsedTail.rowToken,
      parsedTail.rowIsNumeric,
      block.rowOrder,
      block.numericRowRange,
    );
    if (!rowRes.ok) {
      const closest = pickModeledSeatInSection(
        venue,
        block,
        computeAlongCoordinate(block, secNum, null),
        0.5,
      );
      return {
        status: 'not-found',
        reason: `Row ${parsedTail.rowToken} is out of range for Section ${secNum} in ${venue.name} (${rowRes.validRangeText}).`,
        closestSeat: closest,
      };
    }

    if (
      parsedTail.seatNumber !== null &&
      (parsedTail.seatNumber < 1 ||
        parsedTail.seatNumber > block.seatsPerSectionRow)
    ) {
      const clampedSeat = Math.min(
        block.seatsPerSectionRow,
        Math.max(1, parsedTail.seatNumber),
      );
      const closest = pickModeledSeatInSection(
        venue,
        block,
        computeAlongCoordinate(block, secNum, clampedSeat),
        rowRes.depth01,
      );
      return {
        status: 'not-found',
        reason: `Seat ${parsedTail.seatNumber} is out of range for Section ${secNum} (valid seats: 1–${block.seatsPerSectionRow}).`,
        closestSeat: closest,
      };
    }

    const uAlong = computeAlongCoordinate(block, secNum, parsedTail.seatNumber);
    const seat = pickModeledSeatInSection(venue, block, uAlong, rowRes.depth01);
    if (!seat) return null;

    const realSection = `Section ${secNum}`;
    return {
      status: 'found',
      seat,
      mapping: {
        queriedLabel: formatTicketLabel(
          realSection,
          rowRes.displayRow,
          parsedTail.seatNumber,
        ),
        realSection,
        realRow: rowRes.displayRow,
        realSeatNumber: parsedTail.seatNumber,
        downscaleRatio,
        note: block.viewNote,
      },
    };
  }

  // 2. Named real-world floor / standing zone lookup (longest alias first; optional Section/Block/Zone lead-in)
  const leadInMatch = trimmed.match(
    /^(?:section|sect|sec|block|blk|zone)\s*\.?\s+(.+)$/i,
  );
  const hadFloorZoneLeadIn = leadInMatch !== null;
  const floorCandidate = (leadInMatch ? leadInMatch[1]! : trimmed)
    .replace(/\s+/g, ' ')
    .trim();
  const upperTrimmed = floorCandidate.toUpperCase();
  const aliasCandidates: Array<{
    readonly alias: string;
    readonly zone: AggregatedFloorZoneSpec;
  }> = [];
  for (const zone of agg.floorZones) {
    for (const alias of zone.aliases) {
      aliasCandidates.push({ alias: alias.toUpperCase(), zone });
    }
  }
  aliasCandidates.sort((a, b) => b.alias.length - a.alias.length);

  for (const { alias, zone } of aliasCandidates) {
    if (
      upperTrimmed === alias ||
      upperTrimmed.startsWith(`${alias} `) ||
      upperTrimmed.startsWith(`${alias}-`) ||
      upperTrimmed.startsWith(`${alias},`) ||
      upperTrimmed.startsWith(`${alias}/`)
    ) {
      const tailStr =
        upperTrimmed === alias ? '' : floorCandidate.slice(alias.length + 1);
      const parsedTail = parseRowSeatTail(tailStr);
      if (!parsedTail) continue;

      // Preserve modeled floor row+seat queries like "Floor A Seat 5" (consistent with
      // "Floor A5", "Floor A-5", "Floor G Seat 5") unless explicitly qualified with
      // Section/Block/Zone or an explicit Row token ("Floor A Row C Seat 5", "Floor Block A Seat 5").
      if (
        !hadFloorZoneLeadIn &&
        /^FLOOR [A-Z]$/.test(alias) &&
        parsedTail.rowToken === null &&
        parsedTail.seatNumber !== null
      ) {
        continue;
      }

      const rowRes = resolveRowDepth01(
        parsedTail.rowToken,
        parsedTail.rowIsNumeric,
        zone.rowOrder,
        zone.numericRowRange,
      );
      if (!rowRes.ok) {
        const closest = pickModeledSeatInFloorZone(venue, zone, 0.5, 0.5);
        return {
          status: 'not-found',
          reason: `Row ${parsedTail.rowToken} is out of range for ${zone.displayName} (${rowRes.validRangeText}).`,
          closestSeat: closest,
        };
      }

      if (
        parsedTail.seatNumber !== null &&
        (parsedTail.seatNumber < 1 || parsedTail.seatNumber > zone.seatsPerRow)
      ) {
        const clampedSeat = Math.min(
          zone.seatsPerRow,
          Math.max(1, parsedTail.seatNumber),
        );
        const closest = pickModeledSeatInFloorZone(
          venue,
          zone,
          (clampedSeat - 0.5) / zone.seatsPerRow,
          rowRes.depth01,
        );
        return {
          status: 'not-found',
          reason: `Seat ${parsedTail.seatNumber} is out of range for ${zone.displayName} (valid seats: 1–${zone.seatsPerRow}).`,
          closestSeat: closest,
        };
      }

      const uLocal =
        parsedTail.seatNumber !== null
          ? (parsedTail.seatNumber - 0.5) / Math.max(1, zone.seatsPerRow)
          : 0.5;
      const seat = pickModeledSeatInFloorZone(
        venue,
        zone,
        uLocal,
        rowRes.depth01,
      );
      if (!seat) return null;

      return {
        status: 'found',
        seat,
        mapping: {
          queriedLabel: formatTicketLabel(
            zone.displayName,
            rowRes.displayRow,
            parsedTail.seatNumber,
          ),
          realSection: zone.displayName,
          realRow: rowRes.displayRow,
          realSeatNumber: parsedTail.seatNumber,
          downscaleRatio,
        },
      };
    }
  }

  return null;
}

/**
 * Formats a concise, transparent user-facing summary for an aggregated stadium seat lookup.
 */
export function formatAggregatedSeatSummary(
  seat: Seat,
  mapping: AggregatedSeatMappingInfo,
): string {
  const base = `Mapped ${mapping.queriedLabel} → ${seat.label} (${seat.id}, ~${mapping.downscaleRatio}:1 aggregated seat)`;
  if (!mapping.note) return `${base}.`;
  const trimmedNote = mapping.note.trim().replace(/\.+$/, '');
  return `${base}. Note: ${trimmedNote}.`;
}
