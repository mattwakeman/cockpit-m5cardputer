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
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";

import cockpit from 'cockpit';

import { type InstalledApp, errorText, launchApp, listApps, listUpdatable, stopApp } from './device';
import { RemoveDialog } from './remove';
import { type Installer, UpdateAll, useStoreApps } from './store';

const _ = cockpit.gettext;

export const Apps = ({ admin, installer }: { admin: boolean, installer: Installer }) => {
    const { busy, install } = installer;
    const store = useStoreApps(busy);
    const [apps, setApps] = useState<InstalledApp[] | null>(null);
    const [updatable, setUpdatable] = useState<string[] | null>(null);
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

    // separate, because apt is slow on the device; without it, the notes are left out
    useEffect(() => { listUpdatable().then(setUpdatable, ex => console.warn(errorText(ex))) }, []);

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

    const updateFor = (app: InstalledApp) => store.apps?.find(offer => offer.update && offer.package === app.package);
    const noSource = (app: InstalledApp) => store.apps && updatable &&
        !store.apps.some(offer => offer.package === app.package) && !(app.package && updatable.includes(app.package));
    const versionText = (app: InstalledApp) =>
        [app.version && cockpit.format(_("Version $0"), app.version), noSource(app) && _("No update source")]
                .filter(Boolean).join(" · ");

    return (
        <Stack hasGutter>
            {store.error &&
                <Alert isInline variant="warning" title={_("Updates could not be checked")}>{store.error}</Alert>}
            {error && <Alert isInline variant="danger" title={_("That did not work")}>{error}</Alert>}
            {!admin &&
                <Alert isInline isPlain variant="info" title={_("Turn on administrative access to update or remove apps.")} />}
            {admin && <div><UpdateAll apps={store.apps} installer={installer} /></div>}
            {!apps && !error && <Spinner aria-label={_("Loading")} />}
            {apps?.length === 0 && <p>{_("No apps were found in the device's launcher.")}</p>}
            {apps && apps.length > 0 &&
                <DataList aria-label={_("Installed apps")} isCompact>
                    {apps.map(app => [app, updateFor(app)] as const).map(([app, update]) =>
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
                                            {" "}
                                            {update &&
                                                <Label color="blue" isCompact>
                                                    {cockpit.format(_("Update to $0"), update.version)}
                                                </Label>}
                                            <div><small>{versionText(app)}</small></div>
                                            {app.comment && <div><small>{app.comment}</small></div>}
                                        </DataListCell>,
                                    ]}
                                />
                                <DataListAction
                                    className="app-actions"
                                    id={"actions-" + app.id} aria-label={_("Actions")} aria-labelledby={"app-" + app.id}
                                >
                                    {running === app.id
                                        ? <Button variant="secondary" size="sm" isDisabled={pending} onClick={() => act(stopApp)}>{_("Stop")}</Button>
                                        : !app.terminal &&
                                            <Button variant="secondary" size="sm" isDisabled={pending} onClick={() => act(() => launchApp(app.id))}>
                                                {_("Open on device")}
                                            </Button>}
                                    {admin && update &&
                                        <Button variant="secondary" size="sm" isDisabled={pending || busy} onClick={() => install(update)}>
                                            {_("Update")}
                                        </Button>}
                                    {admin && app.removable &&
                                        <Button variant="secondary" isDanger size="sm" isDisabled={pending || busy} onClick={() => setRemoving(app)}>
                                            {_("Remove")}
                                        </Button>}
                                </DataListAction>
                            </DataListItemRow>
                        </DataListItem>)}
                </DataList>}
            {removing &&
                <RemoveDialog
                    title={removing.name} name={removing.package!} onClose={() => setRemoving(null)}
                    onRemoved={() => { setRemoving(null); refresh() }}
                />}
        </Stack>
    );
};
