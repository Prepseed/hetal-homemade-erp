/**
 * An order written by hand: the strokes of the pen or finger, kept as they were written. Nothing is read out of them.
 */
import { z } from "zod";

/** One page, in the units it was written in. A stroke is x0, y0, x1, y1, … */
export interface InkPage {
  w: number;
  h: number;
  strokes: number[][];
}

/** A written order saved and waiting to be typed up. */
export interface WaitingPage {
  ref: string;
  pages: InkPage[];
  writtenBy: string;
  writtenAt: string;
}

export const INK_PAGES = 6;
/** A longer stroke is carried on as a new one. */
export const INK_STROKE_NUMBERS = 3000;
/** What a request carrying written pages may weigh. */
export const INK_MAX_BYTES = 3 * 1024 * 1024;

const coordinate = z.number().int().min(-10_000).max(10_000);
const size = z.number().int().min(1).max(8000);

export const inkSchema = z
  .array(z.object({ w: size, h: size, strokes: z.array(z.array(coordinate).min(2).max(INK_STROKE_NUMBERS)).max(3000) }))
  .max(INK_PAGES);

/** `POST /api/written`. With `ref`, more has been written on a saved page. */
export const writtenSchema = z.object({ pages: inkSchema, ref: z.string().max(200).optional() });

export const inkedPages = (pages: InkPage[] | undefined): InkPage[] => (pages ?? []).filter((p) => p.strokes.length);
export const hasInk = (pages: InkPage[] | undefined): boolean => inkedPages(pages).length > 0;
