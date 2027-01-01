/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useEffect, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { List, ListItem } from "@patternfly/react-core/dist/esm/components/List/index.js";
import {
    Modal, ModalBody, ModalFooter, ModalHeader
} from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";

import cockpit from 'cockpit';

import { errorText, planRemoval, removeApp } from './device';

const _ = cockpit.gettext;

/* Asks before it removes a package, and shows what else would go */
export const RemoveDialog = ({ title, name, onClose, onRemoved }: {
    title: string, name: string, onClose: () => void, onRemoved: () => void
}) => {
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
            <ModalHeader title={cockpit.format(_("Remove $0?"), title)} titleIconVariant="warning" />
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
                <Button variant="secondary" onClick={onClose} isDisabled={busy}>{_("Cancel")}</Button>
            </ModalFooter>
        </Modal>
    );
};
