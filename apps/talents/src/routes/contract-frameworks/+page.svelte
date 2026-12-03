<script lang="ts">
    import { afterNavigate } from "$app/navigation";
    import { FileSignature } from "@lucide/svelte";
    import { EntityManager } from "@ac/ui";
    import ContractFrameworkForm from "./ContractFrameworkForm.svelte";
    import { listContractFrameworks, readContractFramework, createContractFramework, updateContractFramework, deleteContractFramework } from "./frameworks.remote";
    import { breadcrumbState } from "#lib/stores/breadcrumb.svelte.js";
    import { contractFrameworkSchema } from "@ac/validations/contracts";

    breadcrumbState.set({ feature: "contract-frameworks" });
    let entityManagerRef = $state<{ refresh: () => Promise<void> } | undefined>();

    afterNavigate(({ from }) => {
        if (from) void entityManagerRef?.refresh();
    });
</script>

<div class="space-y-6">
    <h1 class="text-2xl font-black text-gray-900 px-1">Contract Frameworks</h1>
    <EntityManager
        bind:this={entityManagerRef}
        title="Contract Frameworks"
        icon={FileSignature}
        mode="standalone"
        listItemsRemote={listContractFrameworks}
        deleteItemRemote={deleteContractFramework}
        createHref="/contract-frameworks/new"
        createLabel="Create Framework"
        createRemote={createContractFramework}
        createSchema={contractFrameworkSchema}
        updateRemote={updateContractFramework}
        updateSchema={contractFrameworkSchema}
        readItemRemote={(id: string) => readContractFramework({ id })}
        searchPredicate={(fw: any, q: any) => {
            return fw.name.toLowerCase().includes(q.toLowerCase());
        }}
    >
        {#snippet renderItemLabel(fw: any)}
            <div class="flex flex-col">
                <span class="font-medium">{fw.name}</span>
                <span class="text-xs text-gray-500 truncate">{fw.description || "No description"}</span>
            </div>
        {/snippet}

        {#snippet renderForm({ remoteFunction, schema, initialData, onSuccess, onCancel, onDelete, isDeleting, id }: any)}
            <ContractFrameworkForm
                {remoteFunction}
                validationSchema={schema}
                isUpdating={!!id}
                {initialData}
                {onSuccess}
                {onCancel}
                {onDelete}
                {isDeleting}
            />
        {/snippet}
    </EntityManager>
</div>
