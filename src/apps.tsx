/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import {
    DataList, DataListAction, DataListCell, DataListItem, DataListItemCells, DataListItemRow
} from "@patternfly/react-core/dist/esm/components/DataList/index.js";
import { Label } from "@patternfly/react-core/dist/esm/components/Label/index.js";
import { List, ListItem } from "@patternfly/react-core/dist/esm/components/List/index.js";
import {
    Modal, ModalBody, ModalFooter, ModalHeader
} from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";

import cockpit from 'cockpit';

import { type InstalledApp, errorText, launchApp, listApps, planRemoval, removeApp, stopApp } from './device';

const _ = cockpit.gettext;

const RemoveDialog = ({ app, onClose, onRemoved }: {
    app: InstalledApp, onClose: () => void, onRemoved: () => void
}) => {
    const name = app.package!;
    const [plan, setPlan] = useState<string[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        planRemoval(name).then(setPlan, ex => setError(errorText(ex)));
    }, [name]);

    const remove = async () => {
        setBusy(true);
        setError(null);
        try {
            await removeApp(name, plan!);
            onRemoved();
        } catch (ex) {
            setError(errorText(ex));
            setBusy(false);
        }
    };

    return (
        <Modal isOpen variant="small" onClose={() => { if (!busy) onClose(); }} aria-label={_("Remove app")}>
            <ModalHeader title={cockpit.format(_("Remove $0?"), app.name)} titleIconVariant="warning" />
            <ModalBody>
                {error && <Alert isInline variant="danger" title={_("The app cannot be removed")}>{error}</Alert>}
                {!plan && !error && <Spinner size="md" aria-label={_("Loading")} />}
                {plan &&
                    <>
                        <p>{_("These packages will be removed:")}</p>
                        <List>{plan.map(item => <ListItem key={item}>{item}</ListItem>)}</List>
                    </>}
            </ModalBody>
            <ModalFooter>
                <Button variant="danger" onClick={remove} isDisabled={!plan || busy} isLoading={busy}>{_("Remove")}</Button>
                <Button variant="link" onClick={onClose} isDisabled={busy}>{_("Cancel")}</Button>
            </ModalFooter>
        </Modal>
    );
};

export const Apps = ({ admin, busy }: { admin: boolean, busy: boolean }) => {
    const [apps, setApps] = useState<InstalledApp[] | null>(null);
    const [running, setRunning] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pending, setPending] = useState(false);
    const [removing, setRemoving] = useState<InstalledApp | null>(null);

    const refresh = useCallback(async () => {
        try {
            const result = await listApps();
            setApps(result.apps);
            setRunning(result.running);
        } catch (ex) {
            setError(errorText(ex));
        }
    }, []);

    // reload when a store installation ends
    useEffect(() => { if (!busy) refresh(); }, [busy, refresh]);

    const act = async (action: () => PromiseLike<unknown>) => {
        setPending(true);
        setError(null);
        try {
            await action();
        } catch (ex) {
            setError(errorText(ex));
        }
        await refresh();
        setPending(false);
    };

    return (
        <Stack hasGutter>
            {error && <Alert isInline variant="danger" title={_("That did not work")}>{error}</Alert>}
            {!apps && !error && <Spinner aria-label={_("Loading")} />}
            {apps?.length === 0 && <p>{_("No apps were found in the device's launcher.")}</p>}
            {apps && apps.length > 0 &&
                <DataList aria-label={_("Installed apps")} isCompact>
                    {apps.map(app =>
                        <DataListItem key={app.id} id={"app-" + app.id}>
                            <DataListItemRow>
                                <DataListItemCells
                                    dataListCells={[
                                        <DataListCell key="icon" isIcon>
                                            {app.icon
                                                ? <img className="app-icon" src={app.icon} alt="" />
                                                : <div className="app-icon" />}
                                        </DataListCell>,
                                        <DataListCell key="name">
                                            <strong>{app.name}</strong>
                                            {" "}
                                            {running === app.id && <Label color="green" isCompact>{_("Running")}</Label>}
                                            {app.comment && <div><small>{app.comment}</small></div>}
                                        </DataListCell>,
                                    ]}
                                />
                                <DataListAction
                                    id={"actions-" + app.id} aria-label={_("Actions")} aria-labelledby={"app-" + app.id}
                                >
                                    {running === app.id
                                        ? <Button variant="secondary" size="sm" isDisabled={pending} onClick={() => act(stopApp)}>{_("Stop")}</Button>
                                        : !app.terminal &&
                                            <Button variant="secondary" size="sm" isDisabled={pending} onClick={() => act(() => launchApp(app.id))}>
                                                {_("Open on device")}
                                            </Button>}
                                    {admin && app.removable &&
                                        <Button variant="link" isDanger size="sm" isDisabled={pending || busy} onClick={() => setRemoving(app)}>
                                            {_("Remove")}
                                        </Button>}
                                </DataListAction>
                            </DataListItemRow>
                        </DataListItem>)}
                </DataList>}
            {removing &&
                <RemoveDialog
                    app={removing} onClose={() => setRemoving(null)}
                    onRemoved={() => { setRemoving(null); refresh() }}
                />}
        </Stack>
    );
};
