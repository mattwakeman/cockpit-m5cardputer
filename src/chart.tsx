/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useState } from 'react';

import cockpit from 'cockpit';

const _ = cockpit.gettext;

export interface Point {
    time: number; // seconds
    values: (number | null)[];
}

const WIDTH = 360;
const HEIGHT = 150;
const LEFT = 36;
const RIGHT = 8;
const TOP = 8;
const BOTTOM = 20;

/* Smallest round limit that holds all values, so the axis rarely jumps */
function roundUp(value: number): number {
    const power = 10 ** Math.floor(Math.log10(value));
    return [1, 2, 5, 10].map(step => step * power).find(limit => limit >= value)!;
}

/* A rolling line chart of the last seconds, with the newest point on the right */
export const LiveChart = ({ label, names, points, seconds, format, range, symmetric }: {
    label: string,
    names: string[],
    points: Point[],
    seconds: number,
    format: (value: number | null) => string,
    range: [number, number], // the least that the axis covers
    symmetric?: boolean,
}) => {
    const [pointer, setPointer] = useState<number | null>(null);

    const all = points.flatMap(point => point.values).filter(value => value !== null);
    let [low, high] = range;
    if (symmetric) {
        high = roundUp(Math.max(high, ...all.map(Math.abs)));
        low = -high;
    } else {
        low = Math.min(low, ...all.map(value => Math.floor(value / 10) * 10));
        high = Math.max(high, ...all.map(value => Math.ceil(value / 10) * 10));
    }

    const now = points[points.length - 1]?.time ?? 0;
    const x = (time: number) => WIDTH - RIGHT - (now - time) / seconds * (WIDTH - LEFT - RIGHT);
    const y = (value: number) => TOP + (high - value) / (high - low) * (HEIGHT - TOP - BOTTOM);

    const line = (series: number) => {
        let pen = "M";
        return points.map(({ time, values }) => {
            const value = values[series];
            if (value === null) {
                pen = "M";
                return "";
            }
            const part = `${pen}${x(time).toFixed(1)} ${y(value).toFixed(1)}`;
            pen = "L";
            return part;
        }).join("");
    };

    const hovered = pointer === null || points.length === 0
        ? null
        : points.reduce((best, point) => Math.abs(x(point.time) - pointer) < Math.abs(x(best.time) - pointer) ? point : best);
    const shown = hovered ?? points[points.length - 1];

    return (
        <figure className="live-chart">
            <svg
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label}
                onPointerMove={event => {
                    const box = event.currentTarget.getBoundingClientRect();
                    setPointer((event.clientX - box.left) / box.width * WIDTH);
                }}
                onPointerLeave={() => setPointer(null)}
            >
                {[low, (low + high) / 2, high].map(tick =>
                    <g key={tick}>
                        <line className="grid" x1={LEFT} x2={WIDTH - RIGHT} y1={y(tick)} y2={y(tick)} />
                        <text x={LEFT - 6} y={y(tick)} textAnchor="end" dominantBaseline="middle">{tick}</text>
                    </g>)}
                <text x={LEFT} y={HEIGHT - 4}>{cockpit.format(_("$0 s ago"), seconds)}</text>
                <text x={WIDTH - RIGHT} y={HEIGHT - 4} textAnchor="end">{_("now")}</text>
                {hovered &&
                    <line className="crosshair" x1={x(hovered.time)} x2={x(hovered.time)} y1={TOP} y2={HEIGHT - BOTTOM} />}
                {names.map((name, i) => <path key={name} className={`series-${i + 1}`} d={line(i)} />)}
                {hovered && names.map((name, i) => {
                    const value = hovered.values[i];
                    return value !== null &&
                        <circle key={name} className={`series-${i + 1}`} cx={x(hovered.time)} cy={y(value)} r={4} />;
                })}
            </svg>
            {/* the legend doubles as the readout: current values, or those under the pointer */}
            <figcaption>
                {names.map((name, i) =>
                    <span key={name}>
                        {names.length > 1 && <i className={`key series-${i + 1}`} />}
                        {names.length > 1 && name} <strong>{format(shown?.values[i] ?? null)}</strong>
                    </span>)}
                {hovered &&
                    <span className="when">{cockpit.format(_("$0 s ago"), (now - hovered.time).toFixed(1))}</span>}
            </figcaption>
        </figure>
    );
};
