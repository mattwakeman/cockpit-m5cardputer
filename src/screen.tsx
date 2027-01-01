/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Flex } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";
import { Stack, StackItem } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";
import { Switch } from "@patternfly/react-core/dist/esm/components/Switch/index.js";

import cockpit from 'cockpit';

import { errorText, openScreen, saveBlob, timestamp } from './device';
import { KEY_CODES } from './keys';

const _ = cockpit.gettext;

const BUTTONS = [
    ["Escape", _("Esc")], ["ArrowLeft", "←"], ["ArrowUp", "↑"], ["ArrowDown", "↓"], ["ArrowRight", "→"],
    ["Enter", _("Enter")],
];

export const Screen = () => {
    const canvas = useRef<HTMLCanvasElement>(null);
    const connection = useRef<ReturnType<typeof openScreen> | null>(null);
    const held = useRef(new Set<number>());
    const [error, setError] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [control, setControl] = useState(false);
    const [active, setActive] = useState(false);
    const [hasPicture, setHasPicture] = useState(false);

    useEffect(() => {
        if (!active)
            return;
        const screen = openScreen(band => {
            const target = canvas.current;
            if (!target)
                return;
            if (target.width !== band.width || target.height !== band.height) {
                target.width = band.width;
                target.height = band.height;
            }
            target.getContext("2d")?.putImageData(new ImageData(band.pixels, band.width), 0, band.firstRow);
            setHasPicture(true);
        }, setProblem);
        connection.current = screen;
        let closed = false;
        const stopped = (message: string) => {
            if (!closed) {
                setError(message);
                setActive(false);
            }
        };
        screen.process.then(() => stopped(_("The screen stopped."))).catch(ex => stopped(errorText(ex)));
        return () => {
            closed = true;
            connection.current = null;
            screen.close();
        };
    }, [active]);

    const press = useCallback((key: string, down: boolean) => {
        const code = KEY_CODES.get(key);
        if (code === undefined || !connection.current)
            return false;
        if (held.current.has(code) !== down) {
            connection.current.sendKey(code, down);
            if (down)
                held.current.add(code);
            else
                held.current.delete(code);
        }
        return true;
    }, []);

    const releaseAll = useCallback(() => {
        held.current.forEach(code => connection.current?.sendKey(code, false));
        held.current.clear();
    }, []);

    const onKey = (event: React.KeyboardEvent, down: boolean) => {
        // Ctrl+Shift+Escape is the way out for people who cannot use a mouse
        if (event.code === "Escape" && event.ctrlKey && event.shiftKey) {
            canvas.current?.blur();
            return;
        }
        if (control && press(event.code, down))
            event.preventDefault();
    };

    const save = () => canvas.current?.toBlob(blob => {
        if (blob)
            saveBlob(blob, `cardputerzero-screen_${timestamp()}.png`);
    });

    if (!active) {
        const start = () => {
            held.current.clear();
            setError(null);
            setProblem(null);
            setControl(false);
            setHasPicture(false);
            setActive(true);
        };
        return (
            <Stack hasGutter>
                {error && <Alert isInline variant="danger" title={_("The screen cannot be shown")}>{error}</Alert>}
                <StackItem><Button onClick={start}>{_("Start live view")}</Button></StackItem>
            </Stack>
        );
    }

    return (
        <Stack hasGutter>
            <Flex>
                <Button variant="secondary" onClick={() => setActive(false)}>{_("Stop live view")}</Button>
                <Button isDisabled={!hasPicture} onClick={save}>{_("Save screenshot")}</Button>
            </Flex>
            <Switch
                id="keyboard-control" label={_("Control with my keyboard")} isChecked={control}
                onChange={(_event, checked) => {
                    releaseAll();
                    setProblem(null);
                    setControl(checked);
                    if (checked)
                        canvas.current?.focus();
                }}
            />
            {problem && <Alert isInline variant="warning" title={_("Key presses do not reach the device")}>{problem}</Alert>}
            <canvas
                ref={canvas} className="device-screen" width={320} height={170} tabIndex={control ? 0 : -1}
                role="img" aria-label={_("Device screen")}
                onKeyDown={event => onKey(event, true)} onKeyUp={event => onKey(event, false)} onBlur={releaseAll}
            />
            {control &&
                <>
                    <Flex>
                        {BUTTONS.map(([key, label]) =>
                            <Button
                                key={key} variant="secondary" aria-label={key}
                                onPointerDown={() => press(key, true)} onPointerUp={() => press(key, false)}
                                onPointerLeave={() => press(key, false)} onPointerCancel={() => press(key, false)}
                                onKeyDown={event => { if (event.key === "Enter" || event.key === " ") press(key, true); }}
                                onKeyUp={() => press(key, false)}
                            >
                                {label}
                            </Button>)}
                    </Flex>
                    <small>
                        {_("Click the screen, then type. Hold Esc to leave an app. Ctrl+Shift+Esc stops typing to the device.")}
                    </small>
                </>}
        </Stack>
    );
};
