/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Card, CardBody, CardTitle } from "@patternfly/react-core/dist/esm/components/Card/index.js";
import { Flex } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";
import { Form, FormGroup } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { FormSelect, FormSelectOption } from "@patternfly/react-core/dist/esm/components/FormSelect/index.js";
import {
    Modal, ModalBody, ModalFooter, ModalHeader
} from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Progress } from "@patternfly/react-core/dist/esm/components/Progress/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";
import { TextInput } from "@patternfly/react-core/dist/esm/components/TextInput/index.js";

import cockpit from 'cockpit';

import {
    type PictureSize, type TimeLapse, type TimeLapseFile, deleteTimeLapse, downloadFile, errorText, listTimeLapses,
    packTimeLapse, startTimeLapse, stopTimeLapse
} from './device';

const _ = cockpit.gettext;

const VIDEO_RATE = 24; // as in helpers/timelapse.py
const MAX_PICTURES = 99999;
const UNITS: [number, string][] = [[1, _("seconds")], [60, _("minutes")], [3600, _("hours")]];

/* A length of time as a number and a unit */
const Duration = ({ id, label, value, unit, onChange }: {
    id: string, label: string, value: string, unit: number, onChange: (value: string, unit: number) => void
}) => (
    <FormGroup label={label} fieldId={id}>
        <Flex flexWrap={{ default: "nowrap" }}>
            <TextInput
                id={id} className="duration" type="number" min={1} value={value}
                onChange={(_event, text) => onChange(text, unit)}
            />
            <FormSelect
                aria-label={cockpit.format(_("$0: unit"), label)} value={unit}
                onChange={(_event, seconds) => onChange(value, Number(seconds))}
            >
                {UNITS.map(([seconds, name]) => <FormSelectOption key={seconds} value={seconds} label={name} />)}
            </FormSelect>
        </Flex>
    </FormGroup>
);

/* The directory name is the local time at the start: 2027-01-31_21-45-00 */
function title({ name }: TimeLapse): string {
    const [year, month, day, hour, minute, second] = name.split(/[-_]/).map(Number);
    return new Date(year, month - 1, day, hour, minute, second)
            .toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

const countText = (count: number) => cockpit.format(cockpit.ngettext("$0 picture", "$0 pictures", count), count);

const Running = ({ lapse, isDisabled, onStop }: { lapse: TimeLapse, isDisabled: boolean, onStop: () => void }) => (
    <>
        <Progress
            title={cockpit.format(_("Running since $0"), title(lapse))}
            value={Math.min(100, lapse.pictures * 100 / (lapse.planned ?? 1))}
            label={cockpit.format(_("$0 of $1"), lapse.pictures, lapse.planned ?? "?")}
            valueText={countText(lapse.pictures)}
        />
        <p>{_("It goes on when you close this page. The live picture is not available until it ends.")}</p>
        <div>
            <Button variant="secondary" isDisabled={isDisabled} onClick={onStop}>{_("Stop time lapse")}</Button>
        </div>
    </>
);

export const TimeLapses = ({ size, onStart, onRunning }: {
    size: PictureSize,
    onStart: () => Promise<void>, // frees the camera
    onRunning: (running: boolean) => void,
}) => {
    const [interval, setInterval] = useState({ value: "5", unit: 1 });
    const [length, setLength] = useState({ value: "30", unit: 60 });
    const [lapses, setLapses] = useState<TimeLapse[]>([]);
    const [running, setRunning] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pending, setPending] = useState<string | null>(null);
    const [deleting, setDeleting] = useState<TimeLapse | null>(null);

    const refresh = useCallback(async () => {
        try {
            const result = await listTimeLapses();
            setLapses(result.lapses);
            setRunning(result.running);
            onRunning(result.running !== null);
        } catch (ex) {
            setError(errorText(ex));
        }
    }, [onRunning]);

    useEffect(() => {
        refresh();
        const timer = window.setInterval(refresh, 5000);
        return () => window.clearInterval(timer);
    }, [refresh]);

    const act = async (description: string, action: () => PromiseLike<unknown>) => {
        setPending(description);
        setError(null);
        try {
            await action();
        } catch (ex) {
            setError(errorText(ex));
        }
        await refresh();
        setPending(null);
    };

    const save = (lapse: TimeLapse, kind: TimeLapseFile) =>
        act(_("Preparing the file"), async () => downloadFile(await packTimeLapse(lapse.name, kind)));

    const seconds = Number(interval.value) * interval.unit;
    const count = Math.floor(Number(length.value) * length.unit / seconds);
    const valid = Number.isInteger(seconds) && seconds >= 1 && count >= 1 && count <= MAX_PICTURES;
    const current = lapses.find(lapse => lapse.name === running);

    return (
        <Card isCompact>
            <CardTitle>{_("Time lapse")}</CardTitle>
            <CardBody>
                <Stack hasGutter>
                    {error && <Alert isInline variant="danger" title={_("That did not work")}>{error}</Alert>}
                    {current && <Running lapse={current} isDisabled={pending !== null} onStop={() => act(_("Stopping"), stopTimeLapse)} />}
                    {!current &&
                        <Form onSubmit={event => event.preventDefault()}>
                            <Flex alignItems={{ default: "alignItemsFlexEnd" }}>
                                <Duration
                                    id="interval" label={_("Take a picture every")} {...interval}
                                    onChange={(value, unit) => setInterval({ value, unit })}
                                />
                                <Duration
                                    id="length" label={_("For")} {...length}
                                    onChange={(value, unit) => setLength({ value, unit })}
                                />
                                <Button
                                    isDisabled={!valid || pending !== null}
                                    onClick={() => act(_("Starting the camera"), async () => {
                                        await onStart();
                                        await startTimeLapse(seconds, count, size);
                                    })}
                                >
                                    {_("Start time lapse")}
                                </Button>
                            </Flex>
                            <p>
                                {valid
                                    ? cockpit.format(
                                        _("$0 at $1 × $2, which makes a video of $3 seconds."), countText(count),
                                        size.width, size.height, Math.max(1, Math.round(count / VIDEO_RATE)))
                                    : cockpit.format(
                                        _("Enter whole seconds, and a length that gives 1 to $0 pictures."), MAX_PICTURES)}
                            </p>
                        </Form>}
                    <span role="status">{pending}</span>
                    {lapses.filter(lapse => lapse !== current).map(lapse =>
                        <Flex key={lapse.name} className="time-lapse" role="group" aria-label={title(lapse)}>
                            <div>
                                <strong>{title(lapse)}</strong>
                                <div><small>{countText(lapse.pictures)} · {cockpit.format_bytes(lapse.size)}</small></div>
                            </div>
                            <Button
                                variant="secondary" size="sm" isDisabled={pending !== null || !lapse.pictures}
                                onClick={() => save(lapse, "avi")}
                            >
                                {_("Save video")}
                            </Button>
                            <Button
                                variant="secondary" size="sm" isDisabled={pending !== null || !lapse.pictures}
                                onClick={() => save(lapse, "zip")}
                            >
                                {_("Save pictures")}
                            </Button>
                            <Button
                                variant="secondary" isDanger size="sm" isDisabled={pending !== null}
                                onClick={() => setDeleting(lapse)}
                            >
                                {_("Delete")}
                            </Button>
                        </Flex>)}
                </Stack>
            </CardBody>
            {deleting &&
                <Modal isOpen variant="small" onClose={() => setDeleting(null)} aria-label={_("Delete time lapse")}>
                    <ModalHeader
                        title={cockpit.format(_("Delete the time lapse of $0?"), title(deleting))} titleIconVariant="warning"
                    />
                    <ModalBody>{_("This deletes its pictures from the device. Files that you saved stay.")}</ModalBody>
                    <ModalFooter>
                        <Button
                            variant="danger"
                            onClick={() => {
                                setDeleting(null);
                                act(_("Deleting"), () => deleteTimeLapse(deleting.name));
                            }}
                        >
                            {_("Delete")}
                        </Button>
                        <Button variant="secondary" onClick={() => setDeleting(null)}>{_("Cancel")}</Button>
                    </ModalFooter>
                </Modal>}
        </Card>
    );
};
