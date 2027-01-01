/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import {
    Card, CardBody, CardFooter, CardHeader, CardTitle
} from "@patternfly/react-core/dist/esm/components/Card/index.js";
import { FormSelect, FormSelectOption } from "@patternfly/react-core/dist/esm/components/FormSelect/index.js";
import { Gallery } from "@patternfly/react-core/dist/esm/layouts/Gallery/index.js";
import { Label } from "@patternfly/react-core/dist/esm/components/Label/index.js";
import {
    Modal, ModalBody, ModalFooter, ModalHeader
} from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Progress } from "@patternfly/react-core/dist/esm/components/Progress/index.js";
import { SearchInput } from "@patternfly/react-core/dist/esm/components/SearchInput/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";
import { ToggleGroup, ToggleGroupItem } from "@patternfly/react-core/dist/esm/components/ToggleGroup/index.js";
import {
    Toolbar, ToolbarContent, ToolbarItem
} from "@patternfly/react-core/dist/esm/components/Toolbar/index.js";

import cockpit from 'cockpit';

import { type InstallProgress, type StoreApp, errorText, installApp, listStore } from './device';

const _ = cockpit.gettext;

const PAGE = 48;

type View = "all" | "installed" | "updates";

const STEPS: Record<InstallProgress["step"], string> = {
    download: _("Downloading"),
    refresh: _("Updating package lists"),
    dependencies: _("Downloading dependencies"),
    install: _("Installing"),
};

const PERMISSIONS: Record<string, string> = {
    additional_hardware: _("extra hardware"),
    background_service: _("background service"),
    camera: _("camera"),
    external_display: _("external display"),
    imu: _("motion sensors"),
    microphone: _("microphone"),
    network: _("network"),
};

export interface Job {
    app: StoreApp;
    progress: InstallProgress | null;
    error: string | null;
    done: boolean;
}

/* Lives above the tabs, so an installation stays visible when switching */
export function useInstaller() {
    const [job, setJob] = useState<Job | null>(null);
    const busy = job !== null && !job.done;

    const install = (app: StoreApp) => {
        const update = (change: Partial<Job>) => setJob(current => current && { ...current, ...change });
        setJob({ app, progress: null, error: null, done: false });
        installApp(app, progress => update({ progress }))
                .then(() => update({ done: true }))
                .catch(ex => update({ done: true, error: errorText(ex) }));
    };
    return { job, busy, install, dismiss: () => setJob(null) };
}

export type Installer = ReturnType<typeof useInstaller>;

export const JobStatus = ({ job, dismiss }: Installer) => {
    if (!job)
        return null;
    const title = job.app.title;
    if (!job.done) {
        const { step, percent } = job.progress ?? { step: "download", percent: null };
        return (
            <Progress
                title={`${title}: ${STEPS[step]}`} value={percent ?? 0}
                {...percent === null && { label: _("Please wait"), valueText: _("Please wait") }}
            />
        );
    }
    const close = <Button variant="link" isInline onClick={dismiss}>{_("Dismiss")}</Button>;
    if (job.error) {
        return (
            <Alert
                isInline variant="danger" title={cockpit.format(_("$0 was not installed"), title)} actionLinks={close}
            >
                <pre className="install-error">{job.error}</pre>
            </Alert>
        );
    }
    return <Alert isInline variant="success" title={cockpit.format(_("$0 is installed"), title)} actionLinks={close} />;
};

const Details = ({ app, admin, busy, onInstall, onClose }: {
    app: StoreApp, admin: boolean, busy: boolean, onInstall: () => void, onClose: () => void
}) => (
    <Modal isOpen variant="medium" onClose={onClose} aria-label={app.title}>
        <ModalHeader title={app.title} description={app.summary} />
        <ModalBody>
            <Stack hasGutter>
                {app.screenshots.length > 0 &&
                    <div className="screenshots">
                        {app.screenshots.map(url => <img key={url} src={url} alt={_("Screenshot")} loading="lazy" />)}
                    </div>}
                <p className="description">{app.description}</p>
                <small>
                    {[app.author, cockpit.format(_("Version $0"), app.version),
                        app.installed && cockpit.format(_("Installed: $0"), app.installed), cockpit.format_bytes(app.size), app.license]
                            .filter(Boolean).join(" · ")}
                </small>
                {app.permissions.length > 0 &&
                    <p>
                        {_("Uses:")} {app.permissions.map(name => PERMISSIONS[name] ?? name).join(", ")}
                    </p>}
                <Alert
                    isInline isPlain variant="warning"
                    title={_("Apps can change anything on the device while they install. Only install apps you trust.")}
                />
                {!admin &&
                    <Alert isInline isPlain variant="info" title={_("Turn on administrative access to install apps.")} />}
            </Stack>
        </ModalBody>
        <ModalFooter>
            {(!app.installed || app.update) &&
                <Button onClick={onInstall} isDisabled={!admin || busy}>
                    {app.update ? _("Update") : _("Install")}
                </Button>}
            <Button variant="link" onClick={onClose}>{_("Close")}</Button>
        </ModalFooter>
    </Modal>
);

/* What the store offers and what is installed; reloaded whenever nothing is busy */
export function useStoreApps(busy: boolean) {
    const [apps, setApps] = useState<StoreApp[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (busy)
            return;
        let closed = false;
        listStore().then(
            list => { if (!closed) { setApps(list); setError(null) } },
            ex => { if (!closed) setError(errorText(ex)); });
        return () => { closed = true };
    }, [busy]);
    return { apps, error };
}

export const Store = ({ admin, installer }: { admin: boolean, installer: Installer }) => {
    const { busy, install } = installer;
    const { apps, error } = useStoreApps(busy);
    const [view, setView] = useState<View>("all");
    const [search, setSearch] = useState("");
    const [category, setCategory] = useState("");
    const [shown, setShown] = useState(PAGE);
    const [selected, setSelected] = useState<StoreApp | null>(null);

    const categories = useMemo(() => [...new Set(apps?.flatMap(app => app.categories))].sort(), [apps]);
    const matches = useMemo(() => {
        const words = search.toLowerCase().split(/\s+/);
        return (apps ?? []).filter(app => {
            if ((view === "installed" && !app.installed) || (view === "updates" && !app.update))
                return false;
            if (category && !app.categories.includes(category))
                return false;
            const text = `${app.title} ${app.summary} ${app.author} ${app.package}`.toLowerCase();
            return words.every(word => text.includes(word));
        });
    }, [apps, view, search, category]);

    if (!apps && !error)
        return <Spinner aria-label={_("Loading")} />;

    const count = (test: (app: StoreApp) => unknown) => apps?.filter(test).length ?? 0;
    const views: [View, string][] = [
        ["all", _("All")],
        ["installed", cockpit.format(_("Installed ($0)"), count(app => app.installed))],
        ["updates", cockpit.format(_("Updates ($0)"), count(app => app.update))],
    ];
    return (
        <Stack hasGutter>
            {error && <Alert isInline variant="danger" title={_("The store cannot be shown")}>{error}</Alert>}
            {apps &&
                <>
                    <Toolbar>
                        <ToolbarContent>
                            <ToolbarItem>
                                <ToggleGroup aria-label={_("Show")}>
                                    {views.map(([id, label]) =>
                                        <ToggleGroupItem
                                            key={id} text={label} buttonId={"show-" + id} isSelected={view === id}
                                            onChange={() => { setView(id); setShown(PAGE) }}
                                        />)}
                                </ToggleGroup>
                            </ToolbarItem>
                            <ToolbarItem>
                                <SearchInput
                                    aria-label={_("Search apps")} placeholder={_("Search apps")} value={search}
                                    onChange={(_event, value) => { setSearch(value); setShown(PAGE) }}
                                    onClear={() => setSearch("")}
                                />
                            </ToolbarItem>
                            <ToolbarItem>
                                <FormSelect
                                    aria-label={_("Category")} value={category}
                                    onChange={(_event, value) => { setCategory(value); setShown(PAGE) }}
                                >
                                    <FormSelectOption value="" label={_("All categories")} />
                                    {categories.map(name => <FormSelectOption key={name} value={name} label={name} />)}
                                </FormSelect>
                            </ToolbarItem>
                            <ToolbarItem alignSelf="center">{cockpit.format(cockpit.ngettext("$0 app", "$0 apps", matches.length), matches.length)}</ToolbarItem>
                        </ToolbarContent>
                    </Toolbar>
                    {matches.length === 0 &&
                        <p>
                            {view === "updates" && !search && !category
                                ? _("Everything installed from the store is up to date.")
                                : _("No apps match.")}
                        </p>}
                    <Gallery hasGutter minWidths={{ default: "16rem" }}>
                        {matches.slice(0, shown).map(app =>
                            <Card key={app.package} isCompact>
                                <CardHeader>
                                    <div className="store-card-header">
                                        {app.icon && <img className="app-icon" src={app.icon} alt="" loading="lazy" />}
                                        <CardTitle>{app.title}</CardTitle>
                                    </div>
                                </CardHeader>
                                <CardBody>{app.summary}</CardBody>
                                <CardFooter>
                                    <Button
                                        variant="secondary" size="sm" onClick={() => setSelected(app)}
                                        aria-label={cockpit.format(_("Details of $0"), app.title)}
                                    >
                                        {_("Details")}
                                    </Button>
                                    {" "}
                                    {app.update
                                        ? <Label color="blue" isCompact>{_("Update available")}</Label>
                                        : app.installed && <Label color="green" isCompact>{_("Installed")}</Label>}
                                </CardFooter>
                            </Card>)}
                    </Gallery>
                    {matches.length > shown &&
                        <Button variant="link" onClick={() => setShown(shown + PAGE)}>{_("Show more")}</Button>}
                </>}
            {selected &&
                <Details
                    app={selected} admin={admin} busy={busy} onClose={() => setSelected(null)}
                    onInstall={() => { install(selected); setSelected(null) }}
                />}
        </Stack>
    );
};
