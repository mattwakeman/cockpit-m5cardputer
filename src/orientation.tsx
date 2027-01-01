/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React from 'react';

import cockpit from 'cockpit';

const _ = cockpit.gettext;

/* All vectors: x to the right of the screen, y to its top edge, z out of it */
export type Vector = [number, number, number];

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vector, b: Vector, factor: number): Vector =>
    [a[0] - b[0] * factor, a[1] - b[1] * factor, a[2] - b[2] * factor];
const degrees = (radians: number) => radians * 180 / Math.PI;

/* How far the top and the right edge are raised. At rest, acceleration points up. */
export const tilt = ([x, y, z]: Vector) => ({
    pitch: degrees(Math.atan2(y, Math.hypot(x, z))),
    roll: degrees(Math.atan2(x, Math.hypot(y, z))),
});

/* Direction of the screen's top edge, clockwise from magnetic north, or null */
export function heading(acceleration: Vector, magnetic: Vector): number | null {
    const gravity = dot(acceleration, acceleration);
    if (gravity === 0)
        return null;
    const level = (v: Vector) => minus(v, acceleration, dot(v, acceleration) / gravity);
    const north = level(magnetic);
    const top = level([0, 1, 0]);
    // undefined when the top edge, or the field, points straight up or down
    if (Math.hypot(...top) < 0.05 || Math.hypot(...north) < 1e-3)
        return null;
    const right: Vector = [
        top[1] * acceleration[2] - top[2] * acceleration[1],
        top[2] * acceleration[0] - top[0] * acceleration[2],
        top[0] * acceleration[1] - top[1] * acceleration[0],
    ];
    const angle = Math.atan2(-dot(north, right) / Math.hypot(...right), dot(north, top) / Math.hypot(...top));
    return (degrees(angle) + 360) % 360;
}

const POINTS = [_("N"), _("NE"), _("E"), _("SE"), _("S"), _("SW"), _("W"), _("NW")];
export const compassPoint = (angle: number) => POINTS[Math.round(angle / 45) % 8];

const LEVEL_RANGE = 30; // degrees at the edge of the dial

export const Level = ({ pitch, roll }: { pitch: number, roll: number }) => {
    // like in a spirit level, the bubble moves to the highest side
    const distance = Math.hypot(pitch, roll);
    const scale = 40 / Math.max(distance, LEVEL_RANGE);
    return (
        <figure className="dial">
            <svg
                viewBox="-60 -60 120 120" role="img"
                aria-label={cockpit.format(_("Level: pitch $0°, roll $1°"), pitch.toFixed(0), roll.toFixed(0))}
            >
                <circle className="rim" r={54} />
                <circle className="grid" r={27} />
                <path className="grid" d="M-54 0H54M0-54V54" />
                <circle className="bubble" cx={roll * scale} cy={-pitch * scale} r={10} />
            </svg>
            <figcaption>
                <strong>{_("Level")}</strong>
                <span>{cockpit.format(_("Pitch $0° · Roll $1°"), pitch.toFixed(0), roll.toFixed(0))}</span>
            </figcaption>
        </figure>
    );
};

export const Compass = ({ angle }: { angle: number | null }) => (
    <figure className="dial">
        <svg
            viewBox="-60 -60 120 120" role="img"
            aria-label={angle === null ? _("Compass: no heading") : cockpit.format(_("Compass: $0°"), angle.toFixed(0))}
        >
            <circle className="rim" r={54} />
            {/* the card turns, so that the heading is always at the top */}
            <g transform={`rotate(${-(angle ?? 0)})`}>
                {Array.from({ length: 24 }, (_unused, i) =>
                    <line key={i} className="grid" y1={-54} y2={i % 6 ? -50 : -46} transform={`rotate(${i * 15})`} />)}
                {[0, 2, 4, 6].map(i =>
                    <text
                        key={i} className={i === 0 ? "north" : undefined} textAnchor="middle" dominantBaseline="central"
                        transform={`rotate(${i * 45}) translate(0 -36) rotate(${(angle ?? 0) - i * 45})`}
                    >
                        {POINTS[i]}
                    </text>)}
                {angle !== null && <path className="needle" d="M0-26L6 0H-6Z" />}
            </g>
            <path className="pointer" d="M0-50L5-59H-5Z" />
        </svg>
        <figcaption>
            <strong>{_("Compass")}</strong>
            <span>{angle === null ? _("No heading") : `${(Math.round(angle) % 360)}° ${compassPoint(angle)}`}</span>
        </figcaption>
    </figure>
);
