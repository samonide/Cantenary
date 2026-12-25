/** The words over the shot: what each says, and the stretch of scroll it is up for. */
import type { WorldState } from "@cantenary/engine";
import { calculateHorizonYear } from "@cantenary/engine";
import { fractionalYear, gravesAt, masonAt } from "./chronicle.js";

export interface Caption {
  id: string;
  /** Name in the chapter rail. */
  label: string;
  from: number;
  to: number;
  place: "centre" | "high-left" | "high-right" | "low-left" | "low-right";
  /** Set over snow, so in dark ink while there is any. */
  onSnow?: true;
}

export const CAPTIONS: readonly Caption[] = [
  { id: "arrive", label: "From the hill", from: -1, to: 0.068, place: "centre" },
  { id: "pace", label: "One a day", from: 0.1, to: 0.182, place: "low-left", onSnow: true },
  { id: "door", label: "The door", from: 0.292, to: 0.368, place: "centre" },
  { id: "nave", label: "The nave", from: 0.405, to: 0.49, place: "centre" },
  { id: "mason", label: "The mason", from: 0.56, to: 0.615, place: "low-right", onSnow: true },
  { id: "stone", label: "Today's stone", from: 0.64, to: 0.7, place: "low-left", onSnow: true },
  { id: "rest", label: "The rest of it", from: 0.76, to: 0.835, place: "centre", onSnow: true },
  { id: "before", label: "Those before", from: 0.885, to: 0.932, place: "low-left", onSnow: true },
  { id: "end", label: "You", from: 0.968, to: 2, place: "centre" },
];

/** Where the rail should scroll to for a chapter. */
export const middle = ({ from, to }: Caption): number => (from < 0 ? 0 : to > 1 ? 1 : (from + to) / 2);

/** 0 to 1: how present a caption is at this point of the scroll. */
export function presence({ from, to }: Caption, progress: number): number {
  const edge = 0.018;
  const ramp = (x: number) => Math.min(1, Math.max(0, x));
  return Math.min(ramp((progress - from) / edge), ramp((to - progress) / edge));
}

const LIFE_YEARS = 80;
const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six"];
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const n = (value: number) => value.toLocaleString("en-US");

export type Lines = Record<string, { title: string; text: string }>;

export function linesFor(world: WorldState, nowMs: number): Lines {
  const { count } = world;
  const { targetTotal, pacingSeconds } = world.meta;
  const year = fractionalYear(nowMs);
  const mason = masonAt(year);
  const dead = gravesAt(year);
  const finished = calculateHorizonYear(count, targetTotal, pacingSeconds, new Date(nowMs).toISOString());
  const lifetime = Math.round((LIFE_YEARS * 365.25 * 86_400) / pacingSeconds);
  const share = ((lifetime / targetTotal) * 100).toFixed(1);
  const ordinal = ORDINALS[mason.index] ?? `${mason.index + 1}th`;
  return {
    arrive: { title: "Cantenary", text: "A cathedral that gets one stone a day." },
    pace: { title: "One stone a day.", text: `${n(count)} so far. ${n(targetTotal - count)} to go.` },
    door: {
      title: `${COUNT_WORDS[dead.length] ?? n(dead.length)} ${dead.length === 1 ? "life" : "lives"} got it this far.`,
      text: "Each of them took it up from the last, and handed it on.",
    },
    nave: { title: "There is no roof.", text: "Nobody alive will stand under one." },
    mason: { title: `${mason.name}, ${mason.age}.`, text: `The ${ordinal} mason. One stone to bring in today. The dog does not help.` },
    stone: { title: `Stone ${n(count)}.`, text: "The whole day's work. Tomorrow's will go somewhere else." },
    rest: { title: "The rest goes there.", text: `Four hundred metres of it, finished around the year ${n(finished)}.` },
    before: {
      title: "Those before.",
      text: dead.length ? `${dead.map((m) => `${m.name}, ${m.from}–${m.to}`).join(". ")}. One plot is open.` : "No one lies here yet.",
    },
    end: {
      title: "You will not see it finished.",
      text: `Live to eighty and you will have shared the world with ${n(lifetime)} of its stones. That is ${share}% of it.`,
    },
  };
}
