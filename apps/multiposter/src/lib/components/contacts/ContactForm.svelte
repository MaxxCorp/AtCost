<script lang="ts">
    import * as m from "#lib/paraglide/messages.js";
    import SharedContactForm from "@ac/ui/components/forms/ContactForm.svelte";
    import { listContacts } from "../../../routes/contacts/list.remote";
    import { checkContactDuplicate } from "../../../routes/contacts/check-duplicate.remote";
    import { type Location, type Contact } from "@ac/validations";
    import { listTags as listTagsRoute } from "../../../routes/tags/list.remote";
    import { createTag as createTagRoute } from "../../../routes/tags/new/create.remote";
    import { updateTag as updateTagRoute } from "../../../routes/tags/[id]/update.remote";
    import { deleteTag as deleteTagRoute } from "../../../routes/tags/[id]/delete.remote";

    import type { Snippet } from "svelte";

    interface Props {
        initialData?: any;
        remoteFunction?: any;
        schema?: any;
        validationSchema?: any;
        isUpdating?: boolean;
        m?: any;
        onSuccess?: (result: any) => void;
        onCancel?: () => void;
        onDelete?: () => Promise<boolean | void> | boolean | void;
        isDeleting?: boolean;
        deleteRemote?: (ids: string[]) => Promise<any>;
        onDeleted?: (id: string) => void;
        cancelHref?: string;
        contactId?: string;
        loading?: boolean;
        listTagsRemote?: any;
        createTagRemote?: any;
        updateTagRemote?: any;
        deleteTagRemote?: any;
        children?: Snippet<[{ onLocationsChange: (ids: string[]) => void }]>;
    }

    const listTagsHandle = listTagsRoute;
    const createTagHandle = createTagRoute;
    const updateTagHandle = updateTagRoute;
    const deleteTagHandle = deleteTagRoute;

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
        loading = false,
        listTagsRemote = listTagsHandle,
        createTagRemote = createTagHandle,
        updateTagRemote = updateTagHandle,
        deleteTagRemote = deleteTagHandle,
        children,
    }: Props = $props();

    let sharedFormRef: ReturnType<typeof SharedContactForm> | undefined = $state();

    export function fillData(data: any) {
        if (sharedFormRef && (sharedFormRef as any).fillData) {
            (sharedFormRef as any).fillData(data);
        }
    }
</script>

<SharedContactForm
    bind:this={sharedFormRef}
    {initialData}
    {remoteFunction}
    {schema}
    {onSuccess}
    {onCancel}
    {onDelete}
    {isDeleting}
    {deleteRemote}
    {onDeleted}
    {cancelHref}
    {contactId}
    {loading}
    {children}
    listContactsRemote={listContacts as any}
    checkDuplicateRemote={checkContactDuplicate as any}
    m={m}
    labels={{
        basicInformation: m.basic_information(),
        displayName: m.display_name(),
        givenName: m.given_name(),
        middleName: m.middle_name(),
        familyName: m.family_name(),
        honorificPrefix: m.honorific_prefix(),
        honorificSuffix: m.honorific_suffix(),
        birthday: m.birthday(),
        gender: m.gender(),
        company: m.company(),
        department: m.department(),
        role: m.role(),
        notes: m.notes(),
        isPublicLabel: m.public_profile(),
        isPublicDescription: m.public_profile_description(),
        notifyOnChangesLabel: m.notification_consent_label(),
        notifyOnChangesDescription: m.notification_consent_description(),
        tagsPlaceholder: m.tag_placeholder(),
        relations: m.relations(),
        contactSearchPlaceholder: m.search_contact_to_link(),
        emailAddresses: m.email_addresses(),
        addEmail: m.add_email(),
        emailPlaceholder: m.email_address(),
        home: m.home_label(),
        work: m.work_label(),
        mobile: m.mobile_label(),
        other: m.other_label(),
        primary: m.primary(),
        phoneNumbers: m.phone_numbers(),
        addPhone: m.add_phone(),
        phonePlaceholder: m.phone_number(),
        saveContact: m.save_contact(),
        cancel: m.cancel(),
        saving: m.loading(),
        errorSomethingWentWrong: m.something_went_wrong(),
        successfullySaved: m.successfully_saved(),
        reportsTo: m.reports_to(),
        cooperatesWith: m.cooperates_with(),
        managerOf: m.manager_of(),
        tags: m.tags(),
        linkTag: m.link_item_label({ item: m.tags() }),
        associatedTags: m.associated_item_label({ item: m.tags() }),
        searchTags: m.search_placeholder({ item: m.tags() }),
        noTags: m.no_items_associated_label({ item: m.tags() }),
        quickCreateTag: m.quick_create(),
        tag: m.tag(),
    }}
    {listTagsRemote}
    {createTagRemote}
    {updateTagRemote}
    {deleteTagRemote}
/>
