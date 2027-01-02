/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Card, CardBody, CardTitle } from "@patternfly/react-core/dist/esm/components/Card/index.js";
import {
    Modal, ModalBody, ModalFooter, ModalHeader
} from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Slider } from "@patternfly/react-core/dist/esm/components/Slider/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";
import { Switch } from "@patternfly/react-core/dist/esm/components/Switch/index.js";

import cockpit from 'cockpit';

import { type Controls, type ExtensionUpdate, changeControl, checkExtension, errorText } from './device';
import { type Installer } from './store';

const _ = cockpit.gettext;

const OUTPUTS: Record<string, string> = {
    grove_5v_out: _("Grove port"),
    ext_5v_out: _("Expansion port"),
};

const Panel = ({ title, children }: { title: string, children: React.ReactNode }) => (
    <Card isCompact>
        <CardTitle>{title}</CardTitle>
        <CardBody><Stack hasGutter>{children}</Stack></CardBody>
    </Card>
);

const Percent = ({ label, value, min = 0, onChange }: {
    label: string, value: number, min?: number, onChange: (value: number) => void
}) => (
    <div className="percent">
        <Slider
            value={value} min={min} max={100} step={5} areCustomStepsContinuous thumbAriaLabel={label}
            onChange={(_event, next) => onChange(Math.round(next))}
        />
        <span>{value} %</span>
    </div>
);

/* Newer versions of this extension */
const Extension = ({ admin, installer }: { admin: boolean, installer: Installer }) => {
    const { job, busy, install } = installer;
    const [found, setFound] = useState<ExtensionUpdate | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (busy)
            return;
        let closed = false;
        checkExtension().then(
            result => { if (!closed) { setFound(result); setError(null) } },
            ex => { if (!closed) setError(errorText(ex)); });
        return () => { closed = true };
    }, [busy]);

    // the old page stays loaded until then
    const updated = job?.done && job.failures.length === 0;
    return (
        <Panel title={_("This extension")}>
            {error && <Alert isInline isPlain variant="warning" title={_("Updates could not be checked")}>{error}</Alert>}
            {!found && !error && <Spinner size="md" aria-label={_("Loading")} />}
            {found &&
                <div>
                    {found.installed
                        ? cockpit.format(_("Version $0"), found.installed)
                        : _("This copy was not installed as a package, so it cannot be updated here.")}
                    {found.installed &&
                        <div>
                            {found.update
                                ? cockpit.format(_("Version $0 is available."), found.version)
                                : _("This is the latest version.")}
                        </div>}
                </div>}
            {found?.update && !admin && <p>{_("Turn on administrative access to update.")}</p>}
            {found?.update && admin &&
                <div>
                    <Button
                        variant="secondary" isDisabled={busy}
                        onClick={() => install({ ...found, title: _("The new version") })}
                    >
                        {_("Update")}
                    </Button>
                </div>}
            {updated && !found?.update &&
                <div>
                    <Button onClick={() => window.parent.location.reload()}>{_("Reload page")}</Button>
                </div>}
        </Panel>
    );
};

export const DeviceControls = ({ admin, installer }: { admin: boolean, installer: Installer }) => {
    const [controls, setControls] = useState<Controls | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [turningOff, setTurningOff] = useState<string | null>(null);
    const [restarting, setRestarting] = useState(false);
    const next = useRef<string[] | null>(null);
    const sending = useRef(false);

    // One change at a time. While a slider moves, only its newest value counts.
    const change = useCallback(async (...action: string[]) => {
        next.current = action;
        if (sending.current)
            return;
        sending.current = true;
        setError(null);
        while (next.current) {
            const current: string[] = next.current;
            next.current = null;
            try {
                const result = await changeControl(...current);
                if (!next.current)
                    setControls(result);
            } catch (ex) {
                setError(errorText(ex));
                // show what the device really does
                if (current[0] !== "read" && !next.current)
                    next.current = ["read"];
            }
        }
        sending.current = false;
    }, []);

    useEffect(() => { change("read") }, [change]);

    const restart = async () => {
        setRestarting(true);
        await change("restart-launcher");
        setRestarting(false);
    };

    const extension = <Extension admin={admin} installer={installer} />;
    if (!controls) {
        return (
            <Stack hasGutter>
                {error
                    ? <Alert isInline variant="danger" title={_("The controls cannot be shown")}>{error}</Alert>
                    : <Spinner aria-label={_("Loading")} />}
                {extension}
            </Stack>
        );
    }

    const { brightness, outputs, volume } = controls;
    const setOutput = (name: string, on: boolean) => {
        setControls({ ...controls, outputs: { ...outputs, [name]: on } });
        change("output", name, on ? "on" : "off");
    };
    return (
        <Stack hasGutter>
            {error && <Alert isInline variant="danger" title={_("That did not work")}>{error}</Alert>}
            {brightness !== null &&
                <Panel title={_("Screen brightness")}>
                    <Percent
                        label={_("Screen brightness")} value={brightness} min={5}
                        onChange={value => { setControls({ ...controls, brightness: value }); change("brightness", `${value}`) }}
                    />
                </Panel>}
            {volume &&
                <Panel title={_("Volume")}>
                    <Percent
                        label={_("Volume")} value={Math.min(100, volume.percent)}
                        onChange={value => {
                            setControls({ ...controls, volume: { ...volume, percent: value } });
                            change("volume", `${value}`);
                        }}
                    />
                    <Switch
                        id="mute" label={_("Mute")} isChecked={volume.muted}
                        onChange={(_event, muted) => {
                            setControls({ ...controls, volume: { ...volume, muted } });
                            change("mute", muted ? "on" : "off");
                        }}
                    />
                </Panel>}
            {Object.keys(outputs).length > 0 &&
                <Panel title={_("5 V power outputs")}>
                    {Object.entries(outputs).map(([name, on]) =>
                        <Switch
                            key={name} id={name} label={OUTPUTS[name] ?? name} isChecked={on}
                            onChange={(_event, checked) => checked ? setOutput(name, true) : setTurningOff(name)}
                        />)}
                </Panel>}
            <Panel title={_("Launcher")}>
                <p>{_("Restart it if the device's own screen is stuck. This also closes an app that is open.")}</p>
                <div>
                    <Button variant="secondary" isDisabled={restarting} isLoading={restarting} onClick={restart}>
                        {_("Restart launcher")}
                    </Button>
                </div>
            </Panel>
            {extension}
            {turningOff &&
                <Modal isOpen variant="small" onClose={() => setTurningOff(null)} aria-label={_("Turn off power")}>
                    <ModalHeader title={cockpit.format(_("Turn off power to the $0?"), OUTPUTS[turningOff].toLowerCase())} />
                    <ModalBody>{_("Anything that gets its power from it stops at once.")}</ModalBody>
                    <ModalFooter>
                        <Button variant="danger" onClick={() => { setOutput(turningOff, false); setTurningOff(null) }}>
                            {_("Turn off")}
                        </Button>
                        <Button variant="secondary" onClick={() => setTurningOff(null)}>{_("Cancel")}</Button>
                    </ModalFooter>
                </Modal>}
        </Stack>
    );
};
