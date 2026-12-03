<script lang="ts">
    import { goto } from "$app/navigation";
    import { getLastListUrl } from "../../utils/listNavigation.js";

    import { toast } from "svelte-sonner";
    import { type Snippet } from "svelte";

    import { Button } from "../button/index.js";
    // @ts-ignore
    import AsyncButton from "../AsyncButton.svelte";
    // @ts-ignore
    import ContactFields from "./ContactFields.svelte";
    import { Trash2 } from "@lucide/svelte";
    import { handleDelete } from "../../hooks/handleDelete.svelte.ts";
    import { useFormValidationFeedback } from "../../hooks/formValidationFeedback.svelte.ts";

    export interface Props {
        initialData?: any;
        remoteFunction?: any;
        schema?: any;

        onSuccess?: (result: any) => void;
        onCancel?: () => void;
        onDelete?: () => Promise<boolean | void> | boolean | void;
        isDeleting?: boolean;
        deleteRemote?: (ids: string[]) => Promise<any>;
        onDeleted?: (id: string) => void;
        cancelHref?: string;
        contactId?: string;
        isUpdating?: boolean;
        loading?: boolean;

        tags?: string[];

        // Injected dependencies to keep it shared
        listContactsRemote: (input?: any) => Promise<any>;
        checkDuplicateRemote?: (input: { emails?: string[]; phones?: string[]; excludeContactId?: string }) => Promise<{ matches: Array<{ id: string; displayName: string; matchedBy: string[] }> }>;
        // Optional snippet for additional sections
        children?: Snippet<[{ onLocationsChange: (ids: string[]) => void }]>;

        labels?: {
            basicInformation?: string;
            displayName?: string;
            givenName?: string;
            middleName?: string;
            familyName?: string;
            honorificPrefix?: string;
            honorificSuffix?: string;
            birthday?: string;
            gender?: string;
            company?: string;
            department?: string;
            role?: string;
            notes?: string;
            isPublicLabel?: string;
            isPublicDescription?: string;
            notifyOnChangesLabel?: string;
            notifyOnChangesDescription?: string;
            tagsPlaceholder?: string;
            relations?: string;
            contactSearchPlaceholder?: string;
            emailAddresses?: string;
            addEmail?: string;
            emailPlaceholder?: string;
            home?: string;
            work?: string;
            mobile?: string;
            other?: string;
            primary?: string;
            phoneNumbers?: string;
            addPhone?: string;
            phonePlaceholder?: string;
            saveContact?: string;
            cancel?: string;
            saving?: string;
            errorSomethingWentWrong?: string;
            successfullySaved?: string;
            reportsTo?: string;
            cooperatesWith?: string;
            managerOf?: string;
            pleaseFixValidation?: string;
            tags?: string;
            linkTag?: string;
            associatedTags?: string;
            searchTags?: string;
            noTags?: string;
            quickCreateTag?: string;
            tag?: string;
        };

        // Tags Configuration
        listTagsRemote?: any;
        createTagRemote?: any;
        deleteTagRemote?: any;
        updateTagRemote?: any;
        readTagRemote?: any;
        createTagSchema?: any;
        updateTagSchema?: any;
        m?: any;
    }

    let {
        initialData = {},
        remoteFunction,
        schema,
        onSuccess,
        onCancel,
        onDelete = undefined,
        isDeleting = false,
        deleteRemote = undefined,
        onDeleted = undefined,
        cancelHref = "/contacts",
        contactId,
        isUpdating = false,
        loading = false,
        listContactsRemote,
        checkDuplicateRemote = undefined,
        children,
        tags = $bindable(),
        labels,
        m,

        listTagsRemote,
        createTagRemote,
        deleteTagRemote,
        updateTagRemote,
        readTagRemote,
        createTagSchema,
        updateTagSchema,
    }: Props = $props();

    const effectiveCancelHref = $derived(getLastListUrl("contacts", cancelHref ?? "/contacts"));

    const i18n = $derived({
        saveContact: labels?.saveContact ?? "Save Contact",
        cancel: labels?.cancel ?? "Cancel",
        saving: labels?.saving ?? "Saving...",
        errorSomethingWentWrong:
            labels?.errorSomethingWentWrong ?? "Oh no! Something went wrong",
        successfullySaved: labels?.successfullySaved ?? "Successfully Saved!",
        pleaseFixValidation:
            labels?.pleaseFixValidation ??
            "Please fix the validation errors in the form.",
    });

    const feedback = useFormValidationFeedback(() => remoteFunction, {
        message: () => i18n.pleaseFixValidation,
    });

    const targetId = $derived(contactId || initialData?.id || initialData?.contact?.id || "");
    const canDelete = $derived((isUpdating || Boolean(contactId)) && Boolean(targetId) && Boolean(onDelete || deleteRemote));
    let deleting = $state(false);

    async function handleDeleteClick() {
        if (!targetId || deleting || isDeleting) return;
        deleting = true;
        try {
            if (onDelete) {
                await onDelete();
            } else if (deleteRemote) {
                const ok = await handleDelete({
                    ids: [targetId],
                    deleteFn: deleteRemote,
                    itemName: (m?.contact?.() ?? "contact").toLowerCase(),
                });
                if (ok) {
                    if (onDeleted) onDeleted(targetId);
                    else await goto(effectiveCancelHref);
                }
            }
        } finally {
            deleting = false;
        }
    }

    const d = (val: any, def: any) =>
        val === undefined || val === null ? def : val;

    // svelte-ignore state_referenced_locally
    let locationIds = $state<string[]>(
        (initialData?.locationIds || (initialData?.locationAssociations ?? initialData?.contact?.locationAssociations ?? []).map(
            (la: any) => la.locationId || la.location?.id,
        )).filter(Boolean),
    );
    const locationIdsJson = $derived(JSON.stringify(locationIds));

    // svelte-ignore state_referenced_locally
    let contactData = $state({
        displayName: d(initialData.displayName ?? initialData.contact?.displayName, ""),
        givenName: d(initialData.givenName ?? initialData.contact?.givenName, ""),
        familyName: d(initialData.familyName ?? initialData.contact?.familyName, ""),
        middleName: d(initialData.middleName ?? initialData.contact?.middleName, ""),
        honorificPrefix: d(initialData.honorificPrefix ?? initialData.contact?.honorificPrefix, ""),
        honorificSuffix: d(initialData.honorificSuffix ?? initialData.contact?.honorificSuffix, ""),
        company: d(initialData.company ?? initialData.contact?.company, ""),
        role: d(initialData.role ?? initialData.contact?.role, ""),
        department: d(initialData.department ?? initialData.contact?.department, ""),
        gender: d(initialData.gender ?? initialData.contact?.gender, ""),
        birthday: d(
            (initialData.birthday ?? initialData.contact?.birthday)
                ? (initialData.birthday ?? initialData.contact.birthday) instanceof Date
                    ? (initialData.birthday ?? initialData.contact.birthday).toISOString().split("T")[0]
                    : String(initialData.birthday ?? initialData.contact.birthday).split("T")[0]
                : "",
            "",
        ),
        notes: d(initialData.notes ?? initialData.contact?.notes, ""),
        isPublic: d(initialData.isPublic ?? initialData.contact?.isPublic, false),
        notifyOnChanges: d(initialData.notifyOnChanges ?? initialData.contact?.notifyOnChanges, false),
    });

    // svelte-ignore state_referenced_locally
    let emails = $state([...d(initialData.emails ?? initialData.contact?.emails, [])]);
    // svelte-ignore state_referenced_locally
    let phones = $state([...d(initialData.phones ?? initialData.contact?.phones, [])]);
    // svelte-ignore state_referenced_locally
    let relations = $state([...d(initialData.relations ?? initialData.contact?.relations, [])]);
    // svelte-ignore state_referenced_locally
    let addresses = $state([...d(initialData.addresses ?? initialData.contact?.addresses, [])]);
    // svelte-ignore state_referenced_locally
    let tagsInput = $state(
        (initialData.tags ?? initialData.contact?.tags ?? tags ?? [])
            .map((t: any) => t.name || t)
            .join(", ") || (!contactId ? "Customer" : ""),
    );

    $effect(() => {
        const currentTags = initialData.tags ?? initialData.contact?.tags;
        if (currentTags) {
            tagsInput = currentTags
                .map((t: any) => t.name || t)
                .join(", ");
        }
    });

    const emailsJson = $derived(JSON.stringify(emails.filter((e) => e.value)));
    const phonesJson = $derived(JSON.stringify(phones.filter((p) => p.value)));
    const relationsJson = $derived(JSON.stringify(relations));
    const addressesJson = $derived(
        JSON.stringify(addresses.filter((a) => a.street || a.city)),
    );
    const tagsJson = $derived(
        JSON.stringify(
            tagsInput
                .split(",")
                .map((t: string) => t.trim())
                .filter(Boolean),
        ),
    );

    let duplicateMatches = $state<Array<{ id: string; displayName: string; matchedBy: string[] }>>([]);
    $effect(() => {
        const checker = checkDuplicateRemote;
        if (!checker) {
            duplicateMatches = [];
            return;
        }
        const emailVals = emails.map((e: any) => (e?.value ?? "").trim()).filter(Boolean);
        const phoneVals = phones.map((p: any) => (p?.value ?? "").trim()).filter((p: string) => p.replace(/\D/g, "").length >= 4);
        if (emailVals.length === 0 && phoneVals.length === 0) {
            duplicateMatches = [];
            return;
        }
        let cancelled = false;
        const timer = setTimeout(() => {
            void checker({
                emails: emailVals,
                phones: phoneVals,
                excludeContactId: contactId || undefined,
            })
                .then((res) => {
                    if (!cancelled) {
                        duplicateMatches = res?.matches ?? [];
                    }
                })
                .catch(() => {
                    if (!cancelled) duplicateMatches = [];
                });
        }, 350);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    });

    const prefix = $derived(contactId ? "data.contact" : "contact");

    export function fillData(data: any) {
        if (!data) return;

        // Fill contact data only if empty
        if (data.displayName && !contactData.displayName)
            contactData.displayName = data.displayName;
        if (data.givenName && !contactData.givenName)
            contactData.givenName = data.givenName;
        if (data.familyName && !contactData.familyName)
            contactData.familyName = data.familyName;
        if (data.company && !contactData.company)
            contactData.company = data.company;
        if (data.role && !contactData.role) contactData.role = data.role;

        // Emails
        if (data.emails && data.emails.length > 0) {
            const newEmails = data.emails.filter(
                (e: any) =>
                    !emails.some((existing) => existing.value === e.value),
            );
            if (newEmails.length > 0) {
                // If there's an empty email field, use it first
                const emptyIdx = emails.findIndex((e) => !e.value);
                if (emptyIdx !== -1) {
                    emails[emptyIdx] = { ...emails[emptyIdx], ...newEmails[0] };
                    newEmails.shift();
                }
                emails = [...emails, ...newEmails];
            }
        }

        // Phones
        if (data.phones && data.phones.length > 0) {
            const newPhones = data.phones.filter(
                (p: any) =>
                    !phones.some((existing) => existing.value === p.value),
            );
            if (newPhones.length > 0) {
                const emptyIdx = phones.findIndex((p) => !p.value);
                if (emptyIdx !== -1) {
                    phones[emptyIdx] = { ...phones[emptyIdx], ...newPhones[0] };
                    newPhones.shift();
                }
                phones = [...phones, ...newPhones];
            }
        }

        // Addresses
        if (data.addresses && data.addresses.length > 0) {
            const newAddresses = data.addresses.filter(
                (a: any) =>
                    !addresses.some(
                        (existing) =>
                            existing.street === a.street &&
                            existing.city === a.city,
                    ),
            );
            if (newAddresses.length > 0) {
                const emptyIdx = addresses.findIndex(
                    (a) => !a.street && !a.city,
                );
                if (emptyIdx !== -1) {
                    addresses[emptyIdx] = {
                        ...addresses[emptyIdx],
                        ...newAddresses[0],
                    };
                    newAddresses.shift();
                }
                addresses = [...addresses, ...newAddresses];
            }
        }
    }
</script>

<form
    {...(remoteFunction as any)
        .preflight(schema)
        .enhance(async ({ submit }: { submit: any }) => {
            try {
                await submit();
                const result = (remoteFunction as any).result;
                const error = (remoteFunction as any).error;

                if (error || (result && result.success === false)) {
                    const msg =
                        error?.message ||
                        result?.error?.message ||
                        result?.error ||
                        i18n.errorSomethingWentWrong;
                    toast.error(msg);
                    return;
                }

                toast.success(i18n.successfullySaved);
                if (onSuccess) onSuccess(result);
                else goto(effectiveCancelHref);
            } catch (error: any) {
                toast.error(error.message || i18n.errorSomethingWentWrong);
            }
        })}
    class="space-y-8"
>
    {#if remoteFunction?.fields}
        {#if contactId && remoteFunction.fields.id}
            <input
                {...remoteFunction.fields.id.as("text", contactId)}
                class="hidden"
            />
        {/if}

        {#if remoteFunction.fields.emailsJson}
            <input
                {...remoteFunction.fields.emailsJson.as(
                    "text",
                    emailsJson ?? "[]",
                )}
                class="hidden"
            />
        {/if}
        {#if remoteFunction.fields.phonesJson}
            <input
                {...remoteFunction.fields.phonesJson.as(
                    "text",
                    phonesJson ?? "[]",
                )}
                class="hidden"
            />
        {/if}
        {#if remoteFunction.fields.relationsJson}
            <input
                {...remoteFunction.fields.relationsJson.as(
                    "text",
                    relationsJson ?? "[]",
                )}
                class="hidden"
            />
        {/if}
        {#if remoteFunction.fields.addressesJson}
            <input
                {...remoteFunction.fields.addressesJson.as(
                    "text",
                    addressesJson ?? "[]",
                )}
                class="hidden"
            />
        {/if}
        {#if remoteFunction.fields.tagsJson}
            <input
                {...remoteFunction.fields.tagsJson.as("text", tagsJson ?? "[]")}
                class="hidden"
            />
        {/if}
    {/if}

    <ContactFields
        bind:contactData
        bind:emails
        bind:phones
        bind:relations
        bind:tagsInput
        bind:locationIds
        bind:addresses
        {prefix}
        {contactId}
        {listContactsRemote}
        {labels}
        {m}
        rf={remoteFunction}
        {listTagsRemote}
        {createTagRemote}
        {deleteTagRemote}
        {updateTagRemote}
        {readTagRemote}
        {createTagSchema}
        {updateTagSchema}
        initialTags={initialData.tags ?? initialData.contact?.tags ?? []}
    />

    {#if children}
        {@render children({
            onLocationsChange: (ids: string[]) => (locationIds = ids),
        })}
    {/if}

    {#if remoteFunction?.fields?.locationIdsJson}
        <input
            {...remoteFunction.fields.locationIdsJson.as(
                "text",
                locationIdsJson,
            )}
            class="hidden"
        />
    {/if}

    {#if duplicateMatches.length > 0}
        <div class="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 space-y-1.5">
            <p class="font-semibold">
                {m?.duplicate_contact_warning
                    ? m.duplicate_contact_warning({
                          name: duplicateMatches[0].displayName,
                          matchedBy: duplicateMatches[0].matchedBy.join(", "),
                      })
                    : `Possible duplicate contact found: ${duplicateMatches[0].displayName} (matched by ${duplicateMatches[0].matchedBy.join(", ")}).`}
            </p>
            <div class="flex flex-wrap gap-2">
                {#each duplicateMatches as match (match.id)}
                    <a
                        href={`/contacts/${match.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-xs font-medium text-amber-800 underline hover:text-amber-950"
                    >
                        {match.displayName} ({match.matchedBy.join(", ")})
                    </a>
                {/each}
            </div>
        </div>
    {/if}

    <div class="flex items-center justify-between gap-3 pt-6 border-t">
        <div>
            {#if canDelete}
                <AsyncButton
                    type="button"
                    variant="destructive"
                    loading={isDeleting || deleting}
                    loadingLabel={m?.deleting?.() ?? "Deleting..."}
                    onclick={handleDeleteClick}
                >
                    <Trash2 class="w-4 h-4 mr-1.5" />
                    {m?.delete?.() ?? "Delete"}
                </AsyncButton>
            {/if}
        </div>
        <div class="flex justify-end gap-3 ml-auto">
            {#if onCancel}
                <Button variant="secondary" type="button" onclick={onCancel}
                    >{i18n.cancel}</Button
                >
            {:else}
                <Button href={effectiveCancelHref} variant="secondary" type="button"
                    >{i18n.cancel}</Button
                >
            {/if}
            <AsyncButton
                type="submit"
                loading={(remoteFunction && remoteFunction.pending) || loading}
                loadingLabel={i18n.saving}
            >
                {i18n.saveContact}
            </AsyncButton>
        </div>
    </div>
</form>
