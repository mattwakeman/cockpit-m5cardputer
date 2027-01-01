/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Card, CardBody, CardTitle } from "@patternfly/react-core/dist/esm/components/Card/index.js";
import { Gallery } from "@patternfly/react-core/dist/esm/layouts/Gallery/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";

import cockpit from 'cockpit';

import { LiveChart } from './chart';
import { type Reading, errorText, watchSensors } from './device';
import { Compass, Level, heading, tilt } from './orientation';

const _ = cockpit.gettext;

const SECONDS = 30;
const AXES = ["X", "Y", "Z"];

interface Sample {
    time: number;
    reading: Reading;
}

const unit = (suffix: string, digits = 0) => (value: number | null | undefined) =>
    value === null || value === undefined
        ? "–"
        : `${value.toFixed(digits).replace(/^-(?=[0.]+$)/, "")} ${suffix}`;

const Panel = ({ title, children }: { title: string, children: React.ReactNode }) => (
    <Card isCompact>
        <CardTitle>{title}</CardTitle>
        <CardBody>{children}</CardBody>
    </Card>
);

const Battery = ({ battery }: { battery: NonNullable<Reading["battery"]> }) => {
    const { percent, status, volts, milliamps, celsius } = battery;
    const low = percent !== null && status === "Discharging" && percent <= 20;
    const level = low ? (percent <= 10 ? "critical" : "warning") : "normal";
    return (
        <Panel title={_("Battery")}>
            <div className="headline">{unit("%")(percent)}</div>
            <div
                className={`meter ${level}`} role="meter" aria-label={_("Battery charge")}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? 0}
            >
                <div style={{ inlineSize: `${percent ?? 0}%` }} />
            </div>
            <div>{[status, low && _("Battery low")].filter(Boolean).join(" · ")}</div>
            <div className="details">
                {[unit("V", 2)(volts), unit("mA")(milliamps), unit("°C", 1)(celsius)].join(" · ")}
            </div>
        </Panel>
    );
};

export const Sensors = () => {
    const [samples, setSamples] = useState<Sample[]>([]);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let closed = false;
        const process = watchSensors(reading => {
            const time = performance.now() / 1000;
            setSamples(old => [...old.filter(sample => time - sample.time <= SECONDS), { time, reading }]);
        });
        process.catch(ex => { if (!closed) setError(errorText(ex)); });
        return () => {
            closed = true;
            process.close("terminated");
        };
    }, []);

    if (error !== null)
        return <Alert isInline variant="danger" title={_("The sensors cannot be read")}>{error}</Alert>;
    if (samples.length === 0)
        return <Spinner aria-label={_("Loading")} />;

    const { battery, cpu, acceleration, rotation, magnetic } = samples[samples.length - 1].reading;
    const motion = (kind: "acceleration" | "rotation" | "magnetic") =>
        samples.map(({ time, reading }) => ({ time, values: reading[kind] ?? [null, null, null] }));

    return (
        <Gallery hasGutter minWidths={{ default: "20rem" }} className="sensors">
            {battery && <Battery battery={battery} />}
            {cpu !== null &&
                <Panel title={_("Processor temperature")}>
                    <LiveChart
                        label={_("Processor temperature")} names={[_("Temperature")]} seconds={SECONDS}
                        points={samples.map(({ time, reading }) => ({ time, values: [reading.cpu] }))}
                        range={[30, 90]} format={unit("°C", 1)}
                    />
                </Panel>}
            {acceleration &&
                <Panel title={_("Orientation")}>
                    <div className="dials">
                        <Level {...tilt(acceleration)} />
                        {magnetic && <Compass angle={heading(acceleration, magnetic)} />}
                    </div>
                    {magnetic && <div className="details">{_("The compass is not calibrated, so the heading is approximate.")}</div>}
                </Panel>}
            {acceleration &&
                <Panel title={_("Acceleration")}>
                    <LiveChart
                        label={_("Acceleration")} names={AXES} seconds={SECONDS} points={motion("acceleration")}
                        symmetric range={[-10, 10]} format={unit("m/s²", 1)}
                    />
                </Panel>}
            {rotation &&
                <Panel title={_("Rotation")}>
                    <LiveChart
                        label={_("Rotation")} names={AXES} seconds={SECONDS} points={motion("rotation")}
                        symmetric range={[-50, 50]} format={unit("°/s")}
                    />
                </Panel>}
            {magnetic &&
                <Panel title={_("Magnetic field")}>
                    <LiveChart
                        label={_("Magnetic field")} names={AXES} seconds={SECONDS} points={motion("magnetic")}
                        symmetric range={[-100, 100]} format={unit("µT")}
                    />
                </Panel>}
            {!battery && cpu === null && !acceleration && !rotation && !magnetic &&
                <p>{_("No sensors were found.")}</p>}
        </Gallery>
    );
};
