<script lang="ts">
    import {
        Briefcase,
        DollarSign,
        Calendar,
        FileText,
        MapPin,
        X,
        User,
        Trash2,
    } from "@lucide/svelte";
    import { onMount } from "svelte";
    import { toast } from "svelte-sonner";
    import { goto } from "$app/navigation";
    import {
        upsertTalent,
        listSystemUsers,
    } from "../../../routes/talents/talents.remote";
    import { createTalent } from "../../../routes/talents/new/create.remote";
    import { deleteTalent } from "../../../routes/talents/[id]/delete.remote";
    import { listContacts } from "../../../routes/contacts/list.remote";
    import { listLocations } from "../../../routes/locations/list.remote";
    import { createLocation } from "../../../routes/locations/new/create.remote";
    import { updateLocation } from "../../../routes/locations/[id]/update.remote";
    import { deleteLocation } from "../../../routes/locations/[id]/delete.remote";
    import { readLocation } from "../../../routes/locations/[id]/read.remote";
    import { listTags as listTagsRemote } from "../../../routes/tags/list.remote";
    import { createTag as createTagRemote } from "../../../routes/tags/new/create.remote";
    import { updateTag as updateTagRemote } from "../../../routes/tags/[id]/update.remote";
    import {
        unifiedTalentSchema,
        createLocationSchema,
        updateLocationSchema,
        createTalentSchema,
        PIPELINE_STAGES,
    } from "@ac/validations";
    import { listJobPostings } from "../../../routes/recruitment/recruitment.remote";
    import SyncCheckboxBlock from "#lib/components/sync/SyncCheckboxBlock.svelte";
    import {
        Button,
        AsyncButton,
        ContactFields,
        ContactManager,
        EntityManager,
        LocationForm,
        handleDelete,
        matchContactSearch,
        getLastListUrl,
        useFormValidationFeedback,
    } from "@ac/ui";
    import * as m from "#lib/paraglide/messages.js";
    import { getLocationFilterGroups, getTalentFilterGroups, getContactFilterGroups } from "#lib/filters/index.js";

    interface Props {
        initialData?: any;
        talentId?: string;
        cancelHref?: string;
        onSuccess?: (result: any) => void;
        onCancel?: () => void;
        onDelete?: () => Promise<boolean | void> | boolean | void;
        isDeleting?: boolean;
        onDeleted?: (id: string) => void;
        remoteFunction?: any;
    }

    let {
        initialData = {},
        talentId,
        cancelHref = "/talents",
        onSuccess,
        onCancel,
        onDelete = undefined,
        isDeleting = false,
        onDeleted = undefined,
        remoteFunction = upsertTalent,
    }: Props = $props();

    const effectiveCancelHref = $derived(getLastListUrl("talents", cancelHref));
    const targetId = $derived(talentId || initialData?.id || "");
    const canDelete = $derived(Boolean(targetId));
    let deleting = $state(false);

    async function handleDeleteClick() {
        if (!targetId || deleting || isDeleting) return;
        deleting = true;
        try {
            if (onDelete) {
                await onDelete();
            } else {
                const ok = await handleDelete({
                    ids: [targetId],
                    deleteFn: async (ids: string[]) => deleteTalent(ids[0]),
                    itemName: (m.talent?.() || "talent").toLowerCase(),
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

    const rf = $derived(remoteFunction);

    const listTagsHandle = listTagsRemote;
    const createTagHandle = createTagRemote;
    const updateTagHandle = updateTagRemote;

    const d = (val: any, def: any) =>
        val === undefined || val === null ? def : val;

    // Initialize state from initialData directly
    let systemUsers = $state<any[]>([]);
    let allLocations = $state<any[]>([]);

    // Helper to get nested initial data
    const getInitial = (path: string, defaultValue: any) => {
        const parts = path.split(".");
        let current = initialData;
        for (const part of parts) {
            if (current === undefined || current === null) return defaultValue;
            current = current[part];
        }
        return current === undefined || current === null
            ? defaultValue
            : current;
    };

    // svelte-ignore state_referenced_locally
    let emails = $state<any[]>(
        getInitial("contact.emails", [
            { value: "", type: "work", primary: true },
        ]),
    );
    // svelte-ignore state_referenced_locally
    let phones = $state<any[]>(getInitial("contact.phones", []));
    // svelte-ignore state_referenced_locally
    let relations = $state<any[]>(getInitial("contact.relations", []));
    // svelte-ignore state_referenced_locally
    let tagsInput = $state(
        (getInitial("contact.tags", []) as any[])
            .map((t: any) => (typeof t === "string" ? t : (t?.tag?.name || t?.name)))
            .filter(Boolean)
            .join(", "),
    );
    // svelte-ignore state_referenced_locally
    let locationIds = $state<string[]>(
        (getInitial("contact.locationAssociations", []) as any[]).map(
            (la: any) => la.locationId,
        ),
    );
    // svelte-ignore state_referenced_locally
    let addresses = $state<any[]>(getInitial("contact.addresses", []));
    let autoLinked = $state(false);
    // svelte-ignore state_referenced_locally
    let linkedUserId = $state<string | null>(
        getInitial("linkedUser.id", getInitial("contact.linkedUserId", null)),
    );

    // svelte-ignore state_referenced_locally
    let contactData = $state({
        id: d(initialData?.contactId || initialData?.contact?.id, undefined),
        displayName: d(initialData?.contact?.displayName, ""),
        givenName: d(initialData?.contact?.givenName, ""),
        middleName: d(initialData?.contact?.middleName, ""),
        familyName: d(initialData?.contact?.familyName, ""),
        honorificPrefix: d(initialData?.contact?.honorificPrefix, ""),
        honorificSuffix: d(initialData?.contact?.honorificSuffix, ""),
        company: d(initialData?.contact?.company, ""),
        role: d(initialData?.contact?.role, ""),
        department: d(initialData?.contact?.department, ""),
        gender: d(initialData?.contact?.gender, ""),
        birthday: d(
            initialData?.contact?.birthday
                ? String(initialData.contact.birthday).split("T")[0]
                : "",
            "",
        ),
        notes: d(initialData?.contact?.notes, ""),
        isPublic: d(initialData?.contact?.isPublic, false),
    });

    // svelte-ignore state_referenced_locally
    let talentData = $state({
        id: talentId || d(initialData?.id, undefined),
        status: d(initialData?.status, "applicant"),
        pipelineStage: d(initialData?.pipelineStage, "applied"),
        jobPostingId: d(initialData?.jobPostingId, ""),
        department: d(initialData?.department || initialData?.contact?.department, ""),
        jobTitle: d(initialData?.jobTitle, ""),
        salaryExpectation: d(initialData?.salaryExpectation, ""),
        availabilityDate: d(
            initialData?.availabilityDate
                ? String(initialData.availabilityDate).split("T")[0]
                : "",
            "",
        ),
        onboardingStatus: d(initialData?.onboardingStatus, ""),
        resumeUrl: d(initialData?.resumeUrl, ""),
        source: d(initialData?.source, ""),
        internalNotes: d(initialData?.internalNotes, ""),
    });

    const jobPostingsQuery = listJobPostings({});
    const jobPostings = $derived(jobPostingsQuery.current?.data ?? []);

    // Track selected contact for EntityManager list
    // svelte-ignore state_referenced_locally
    let selectedContactList = $state<any[]>(
        initialData?.contact ? [initialData.contact] : [],
    );

    function handleContactSelect(c: any) {
        if (!c) return;

        selectedContactList = [c];
        contactData.id = c.id;
        contactData.displayName = c.displayName || "";
        contactData.givenName = c.givenName || "";
        contactData.familyName = c.familyName || "";
        contactData.middleName = c.middleName || "";
        contactData.honorificPrefix = c.honorificPrefix || "";
        contactData.honorificSuffix = c.honorificSuffix || "";
        contactData.company = c.company || "";
        contactData.role = c.role || "";
        contactData.department = c.department || "";
        contactData.gender = c.gender || "";
        contactData.birthday = c.birthday
            ? String(c.birthday).split("T")[0]
            : "";
        contactData.notes = c.notes || "";
        contactData.isPublic = !!c.isPublic;

        emails =
            c.emails?.length > 0
                ? c.emails.map((e: any) => ({
                      value: e.value,
                      type: e.type,
                      primary: e.primary,
                  }))
                : [{ value: "", type: "work", primary: true }];

        phones =
            c.phones?.length > 0
                ? c.phones.map((p: any) => ({
                      value: p.value,
                      type: p.type,
                      primary: p.primary,
                  }))
                : [];

        addresses =
            c.addresses?.length > 0
                ? c.addresses.map((a: any) => ({ ...a }))
                : [];

        relations =
            c.relations?.length > 0
                ? c.relations.map((r: any) => ({ ...r }))
                : [];

        tagsInput = (c.tags || [])
            .map((t: any) => (typeof t === "string" ? t : (t?.tag?.name || t?.name)))
            .filter(Boolean)
            .join(", ");

        locationIds = (c.locationAssociations || []).map(
            (la: any) => la.locationId,
        );

        linkedUserId = c.linkedUser?.id || null;

        toast.success(`Loaded contact: ${contactData.displayName}`);
    }

    function clearContactSelection() {
        selectedContactList = [];
        contactData.id = undefined;
        // Optionally clear other fields too?
        // User likely wants to start fresh if unlinking.
        contactData.displayName = "";
        contactData.givenName = "";
        contactData.familyName = "";
        contactData.middleName = "";
        contactData.honorificPrefix = "";
        contactData.honorificSuffix = "";
        contactData.company = "";
        contactData.role = "";
        contactData.department = "";
        contactData.gender = "";
        contactData.birthday = "";
        contactData.notes = "";
        contactData.isPublic = false;

        emails = [{ value: "", type: "work", primary: true }];
        phones = [];
        addresses = [];
        relations = [];
        tagsInput = "";
        locationIds = [];
        linkedUserId = null;

        toast.info("Contact selection cleared.");
    }

    const emailsJson = $derived(
        JSON.stringify(emails.filter((e: any) => e.value)),
    );
    const phonesJson = $derived(
        JSON.stringify(phones.filter((p: any) => p.value)),
    );
    const relationsJson = $derived(
        JSON.stringify(
            relations.map((r: any) => ({
                targetContactId: r.targetContactId,
                relationType: r.relationType,
            })),
        ),
    );
    const addressesJson = $derived(
        JSON.stringify(addresses.filter((a: any) => a.street || a.city)),
    );
    const tagsJson = $derived(
        JSON.stringify(
            tagsInput
                .split(",")
                .map((t: string) => t.trim())
                .filter(Boolean),
        ),
    );
    const locationIdsJson = $derived(JSON.stringify(locationIds));

    onMount(async () => {
        if (!initialData?.id && !talentId) {
            if (!tagsInput) tagsInput = "Applicant";
        }
        try {
            const [usersResult, locationsResult] = await Promise.all([
                listSystemUsers(), // Internal query still returns array? Let's check.
                listLocations({}),
            ]);
            systemUsers = Array.isArray(usersResult)
                ? usersResult
                : (usersResult as any).data;
            allLocations = locationsResult.data;
        } catch (e) {
            console.error("Failed to load system users or locations", e);
        }
    });

    function tryAutoLink() {
        if (
            !talentData.id &&
            !linkedUserId &&
            !autoLinked &&
            emails.length > 0 &&
            emails[0]?.value &&
            systemUsers.length > 0
        ) {
            const primaryEmail = emails[0].value.toLowerCase();
            const match = systemUsers.find(
                (u: any) => u.email.toLowerCase() === primaryEmail,
            );
            if (match) {
                linkedUserId = match.id;
                autoLinked = true;
                toast.success(
                    `Automatically linked to system user: ${match.name}`,
                );
            }
        }
    }
    let prevIssuesLength = $state(0);
    function handleStatusChange(newStatus: string) {
        if (newStatus === "hired" && talentData.id) {
            toast.success("Talent marked as hired! Starting onboarding...");
            talentData.onboardingStatus = "not_started";
        }
    }
    const feedback = useFormValidationFeedback(() => rf, {
        message: () => m.please_fix_validation(),
    });
</script>

<form
    class="space-y-8"
    {...rf.preflight(unifiedTalentSchema).enhance(async ({ submit }: any) => {
        try {
            await submit();
            const result = rf.result;
            if (result?.success === false || result?.error) {
                toast.error(
                    result?.error?.message || result?.error || m.save_failed()
                );
                return;
            }
            toast.success(talentId ? m.talent_updated() : m.talent_registered());
            if (onSuccess) onSuccess(result);
            else goto(effectiveCancelHref);
        } catch (error: any) {
            toast.error(error.message || m.something_went_wrong());
        }
    })}
>
    <!-- RPC-based hidden inputs with {#if} guards as requested by USER -->
    {#if rf?.fields?.talent?.id && (talentId || talentData.id)}
        <input
            {...rf.fields.talent.id.as(
                "hidden",
                talentId || talentData.id,
            )}
        />
    {/if}
    {#if rf?.fields?.talent?.contactId && contactData.id}
        <input
            {...rf.fields.talent.contactId.as(
                "hidden",
                contactData.id,
            )}
        />
    {/if}

    <!-- Talent Details -->
        <div class="space-y-6">
            <div
                class="bg-indigo-50/50 p-6 rounded-xl border border-indigo-100 space-y-6"
            >
                <h3
                    class="text-lg font-bold text-indigo-900 flex items-center gap-2"
                >
                    <Briefcase size={20} class="text-indigo-500" />
                    {m.talent_information()}
                </h3>

                <div class="grid grid-cols-1 gap-4">
                    <div class="md:col-span-2">
                        <label
                            for="jobTitle"
                            class="block text-sm font-medium text-gray-700"
                            >{m.job_title()}</label
                        >
                        <div class="mt-1 relative">
                            <div
                                class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none"
                            >
                                <Briefcase size={16} class="text-gray-400" />
                            </div>
                            {#if rf?.fields?.talent?.jobTitle}
                                <input
                                    {...rf.fields.talent.jobTitle.as(
                                        "text",
                                    )}
                                    bind:value={talentData.jobTitle}
                                    placeholder="e.g. Senior Software Engineer"
                                    class="pl-10 block w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                            {/if}
                        </div>
                    </div>

                    <div>
                        <label
                            for="status"
                            class="block text-sm font-medium text-gray-700"
                            >{m.status()}</label
                        >
                        {#if rf?.fields?.talent?.status}
                            <select
                                {...rf.fields.talent.status.as("select")}
                                bind:value={talentData.status}
                                onchange={(e) =>
                                    handleStatusChange(e.currentTarget.value)}
                                class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                            >
                                <option value="applicant">{m.status_applicant()}</option>
                                <option value="active">{m.status_active()}</option>
                                <option value="inactive">{m.status_inactive()}</option>
                                <option value="rejected">{m.status_rejected()}</option>
                            </select>
                        {/if}
                    </div>

                    <div>
                        <label
                            for="salaryExpectation"
                            class="block text-sm font-medium text-gray-700"
                            >{m.salary_expectation()}</label
                        >
                        <div class="mt-1 relative">
                            <div
                                class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none"
                            >
                                <DollarSign size={16} class="text-gray-400" />
                            </div>
                            {#if rf?.fields?.talent?.salaryExpectation}
                                <input
                                    {...rf.fields.talent.salaryExpectation.as("text")}
                                    bind:value={talentData.salaryExpectation}
                                    placeholder="e.g. 85,000"
                                    class="pl-10 block w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                            {/if}
                        </div>
                    </div>

                    <div>
                        <label
                            for="availabilityDate"
                            class="block text-sm font-medium text-gray-700"
                            >{m.availability()}</label
                        >
                        {#if rf?.fields?.talent?.availabilityDate}
                            <input
                                type="date"
                                {...rf.fields.talent.availabilityDate.as(
                                    "date",
                                )}
                                bind:value={talentData.availabilityDate}
                                class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        {/if}
                    </div>

                    <div>
                        <label
                            for="onboardingStatus"
                            class="block text-sm font-medium text-gray-700"
                            >{m.onboarding()}</label
                        >
                        {#if rf?.fields?.talent?.onboardingStatus}
                            <input
                                {...rf.fields.talent.onboardingStatus.as(
                                    "text",
                                )}
                                bind:value={talentData.onboardingStatus}
                                placeholder="Status..."
                                class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        {/if}
                    </div>

                    <div>
                        <label
                            for="pipelineStage"
                            class="block text-sm font-medium text-gray-700"
                            >Pipeline-Phase (Hiring Stage)</label
                        >
                        {#if rf?.fields?.talent?.pipelineStage}
                            <select
                                id="pipelineStage"
                                {...rf.fields.talent.pipelineStage.as("select")}
                                bind:value={talentData.pipelineStage}
                                class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500"
                            >
                                {#each PIPELINE_STAGES as st (st.id)}
                                    <option value={st.id}>{st.labelDe} ({st.labelEn})</option>
                                {/each}
                            </select>
                        {/if}
                    </div>

                    <div>
                        <label
                            for="department"
                            class="block text-sm font-medium text-gray-700"
                            >Fachbereich / Abteilung</label
                        >
                        {#if rf?.fields?.talent?.department}
                            <input
                                id="department"
                                {...rf.fields.talent.department.as("text")}
                                bind:value={talentData.department}
                                placeholder="z.B. Soziale Arbeit & Beratung"
                                class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        {/if}
                    </div>

                    <div class="md:col-span-2">
                        <label
                            for="jobPostingId"
                            class="block text-sm font-medium text-gray-700"
                            >Verknüpfte Stellenausschreibung (Job Role)</label
                        >
                        {#if rf?.fields?.talent?.jobPostingId}
                            <select
                                id="jobPostingId"
                                {...rf.fields.talent.jobPostingId.as("select")}
                                bind:value={talentData.jobPostingId}
                                class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500"
                            >
                                <option value="">— Keine Stellenausschreibung verknüpft —</option>
                                {#each jobPostings as jp (jp.id)}
                                    <option value={jp.id}>{jp.title} ({jp.department})</option>
                                {/each}
                            </select>
                        {/if}
                    </div>
                </div>
            </div>

            <div
                class="bg-gray-50/50 p-6 rounded-xl border border-gray-100 space-y-4"
            >
                <h3
                    class="text-lg font-bold text-gray-900 flex items-center gap-2"
                >
                    <FileText size={20} class="text-gray-500" />
                    {m.internal_notes()}
                </h3>
                {#if rf?.fields?.talent?.internalNotes}
                    <textarea
                        {...rf.fields.talent.internalNotes.as("textarea")}
                        bind:value={talentData.internalNotes}
                        rows="4"
                        placeholder={m.private_notes_placeholder()}
                        class="block w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    ></textarea>
                {/if}
            </div>
        </div>

    {#if rf?.fields?.contact}
        {#if contactData.id && rf.fields.contact.id}
            <input
                {...rf.fields.contact.id.as("hidden", contactData.id)}
            />
        {/if}
        {#if contactData.displayName && rf.fields.contact.displayName}
            <input
                {...rf.fields.contact.displayName.as(
                    "hidden",
                    contactData.displayName,
                )}
            />
        {/if}
        {#if contactData.givenName && rf.fields.contact.givenName}
            <input
                {...rf.fields.contact.givenName.as(
                    "hidden",
                    contactData.givenName,
                )}
            />
        {/if}
        {#if contactData.familyName && rf.fields.contact.familyName}
            <input
                {...rf.fields.contact.familyName.as(
                    "hidden",
                    contactData.familyName,
                )}
            />
        {/if}
        {#if contactData.middleName && rf.fields.contact.middleName}
            <input
                {...rf.fields.contact.middleName.as(
                    "hidden",
                    contactData.middleName,
                )}
            />
        {/if}
        {#if contactData.honorificPrefix && rf.fields.contact.honorificPrefix}
            <input
                {...rf.fields.contact.honorificPrefix.as(
                    "hidden",
                    contactData.honorificPrefix,
                )}
            />
        {/if}
        {#if contactData.honorificSuffix && rf.fields.contact.honorificSuffix}
            <input
                {...rf.fields.contact.honorificSuffix.as(
                    "hidden",
                    contactData.honorificSuffix,
                )}
            />
        {/if}
        {#if contactData.birthday && rf.fields.contact.birthday}
            <input
                {...rf.fields.contact.birthday.as(
                    "hidden",
                    contactData.birthday,
                )}
            />
        {/if}
        {#if contactData.gender && rf.fields.contact.gender}
            <input
                {...rf.fields.contact.gender.as(
                    "hidden",
                    contactData.gender,
                )}
            />
        {/if}
        {#if contactData.company && rf.fields.contact.company}
            <input
                {...rf.fields.contact.company.as(
                    "hidden",
                    contactData.company,
                )}
            />
        {/if}
        {#if contactData.role && rf.fields.contact.role}
            <input
                {...rf.fields.contact.role.as(
                    "hidden",
                    contactData.role,
                )}
            />
        {/if}
        {#if contactData.department && rf.fields.contact.department}
            <input
                {...rf.fields.contact.department.as(
                    "hidden",
                    contactData.department,
                )}
            />
        {/if}
    {/if}
    {#if contactData.notes && rf?.fields?.contact?.notes}
        <input
            {...rf.fields.contact.notes.as(
                "hidden",
                contactData.notes,
            )}
        />
    {/if}
    {#if contactData.isPublic && rf?.fields?.contact?.isPublic}
        <input
            {...rf.fields.contact.isPublic.as(
                "hidden",
                contactData.isPublic,
            )}
        />
    {/if}
    {#if emailsJson}
        <input {...rf.fields.emailsJson.as("hidden", emailsJson)} />
    {/if}
    {#if phonesJson}
        <input {...rf.fields.phonesJson.as("hidden", phonesJson)} />
    {/if}
    {#if relationsJson}
        <input
            {...rf.fields.relationsJson.as("hidden", relationsJson)}
        />
    {/if}
    {#if tagsJson}
        <input {...rf.fields.tagsJson.as("hidden", tagsJson)} />
    {/if}
    {#if addressesJson}
        <input
            {...rf.fields.addressesJson.as("hidden", addressesJson)}
        />
    {/if}
    {#if locationIdsJson}
        <input
            {...rf.fields.locationIdsJson.as(
                "hidden",
                locationIdsJson,
            )}
        />
    {/if}
    <input
        {...rf.fields.linkedUserId.as("hidden", linkedUserId || "")}
    />

    <div class="grid grid-cols-1 gap-6">
        <!-- Contact Information -->
        <div class="space-y-4">
            <div
                class="bg-gray-50/50 p-4 sm:p-6 rounded-xl border border-gray-100 space-y-4"
            >
                <h3
                    class="text-lg font-bold text-gray-900 flex items-center gap-2"
                >
                    <User size={20} class="text-indigo-500" />
                    {m.contacts()}
                </h3>
                <ContactManager
                    title={m.contacts()}
                    icon={User}
                    mode="embedded"
                    singleSelect
                    filters={getContactFilterGroups(m)}
                    initialItems={selectedContactList}
                    listItemsRemote={listContacts}
                    onchange={(_ids: string[], items: any[]) => {
                        if (items && items.length > 0) {
                            handleContactSelect(items[0]);
                        } else {
                            clearContactSelection();
                        }
                    }}
                    showQuickCreateButton={false}
                    linkItemLabel={m.search_existing()}
                    associatedItemLabel={m.selected_contact()}
                    searchPlaceholder={m.search_contacts_placeholder()}
                    noItemsLabel={m.no_contact_selected()}
                    searchPredicate={matchContactSearch}
                    {m}
                />


                <div class="mt-6 pt-6 border-t border-gray-100 space-y-4">
                    <h3
                        class="text-lg font-bold text-gray-900 flex items-center gap-2"
                    >
                        <MapPin size={20} class="text-indigo-500" />
                        {m.locations()}
                    </h3>
                    <p class="text-sm text-gray-500">
                        {m.manage_locations_description()}
                    </p>
                    <EntityManager
                        title={m.locations()}
                        icon={MapPin}
                        mode="embedded"
                        filters={getLocationFilterGroups(m)}
                        initialItems={allLocations.filter((l) =>
                            locationIds.includes(l.id),
                        )}
                        listItemsRemote={listLocations}
                        onchange={(ids: string[]) => {
                            locationIds = ids;
                        }}
                        createRemote={createLocation}
                        createSchema={createLocationSchema}
                        updateRemote={updateLocation}
                        updateSchema={updateLocationSchema}
                        readItemRemote={readLocation}
                        deleteItemRemote={deleteLocation}
                        searchPredicate={(item: any, term: string) =>
                            item.name
                                .toLowerCase()
                                .includes(term.toLowerCase())}
                    >
                        {#snippet renderItemLabel(l: any)}
                            <span>{l.name}</span>
                            {#if l.city}
                                <span class="text-gray-400 text-xs ml-1"
                                    >({l.city})</span
                                >
                            {/if}

                        {/snippet}

                        {#snippet renderForm({
                            remoteFunction: rf,
                            schema,
                            initialData: formData,
                            onSuccess: os,
                            onCancel: oc,
                            onDelete: od,
                            isDeleting: idel,
                            id: lid,
                        }: any)}
                            <LocationForm
                                remoteFunction={rf}
                                validationSchema={schema}
                                initialData={formData}
                                onSuccess={os}
                                onCancel={oc}
                                onDelete={od}
                                isDeleting={idel}
                                isUpdating={!!lid}
                            />
                        {/snippet}
                    </EntityManager>
                </div>

                {#if rf?.fields?.talent?.syncIds}
                    <div class="mt-6 pt-6 border-t border-gray-100">
                        <SyncCheckboxBlock
                            syncFieldConfig={rf.fields.talent.syncIds}
                            initialSelectedIds={initialData?.syncIds || []}
                        />
                    </div>
                {/if}
            </div>
        </div>
    </div>

        

    <div
        class="flex items-center justify-between gap-4 p-6 bg-gray-50 rounded-2xl border border-gray-100"
    >
        <div>
            {#if canDelete}
                <AsyncButton
                    type="button"
                    variant="destructive"
                    loading={isDeleting || deleting}
                    loadingLabel={m.deleting?.() || "Deleting..."}
                    onclick={handleDeleteClick}
                >
                    <Trash2 class="w-4 h-4 mr-1.5" />
                    {m.delete?.() || "Delete"}
                </AsyncButton>
            {/if}
        </div>
        <div class="flex justify-end gap-4 ml-auto">
            <Button
                variant="outline"
                onclick={() => (onCancel ? onCancel() : goto(effectiveCancelHref))}
                >{m.cancel()}</Button
            >
            <AsyncButton type="submit" loading={rf.pending}
                >{talentId ? m.save_changes() : m.register_talent()}</AsyncButton
            >
        </div>
    </div>
</form>
