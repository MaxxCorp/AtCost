<script lang="ts">
	import * as m from "#lib/paraglide/messages.js";
	import { list } from "./list.remote";
	import { removeBulk } from "./[id]/delete.remote";
	import { startBulkSync, processBulkSyncBatch } from "./[id]/sync.remote";
	import { getEmailCampaigns } from "./email-campaigns.remote";
	import Breadcrumb from "#lib/components/ui/Breadcrumb.svelte";
	import Button from "#lib/components/ui/button/button.svelte";
	import AsyncButton from "#lib/components/ui/AsyncButton.svelte";
	import {
		Calendar,
		CircleCheck,
		CircleAlert,
		ChevronDown,
		ChevronRight,
		Mail,
		Eye,
		MousePointer,
		TriangleAlert,
		CircleX,
		UserX,
		Pencil,
		Trash2,
		Plus,
		Search,
		Filter as FilterIcon,
		X,
		ArrowLeft,
		ArrowRight,
		ChevronsLeft,
		ChevronsRight,
		Camera,
		RefreshCw,
		Database,
		Users,
		MapPin,
		Check,
		Globe,
	} from "@lucide/svelte";
	import { BulkActionToolbar } from "@ac/ui";
	import { checkMigrationStatus } from "./migration.remote";
	import MigrationDialog from "#lib/components/sync/MigrationDialog.svelte";

	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import WebhookToggleButton from "#lib/components/synchronizations/WebhookToggleButton.svelte";
	import { authClient } from "#lib/auth.js";
	import { hasAccess } from "#lib/authorization.js";
	import { toast } from "svelte-sonner";
	import { onMount } from "svelte";
	import { SvelteSet } from "svelte/reactivity";
	import { getPreference, setPreference } from "#lib/utils/idb.js";

	const session = authClient.useSession();
	const user = $derived($session.data?.user);
	let showMigrationDialog = $state(false);
	const isAdmin = $derived(hasAccess(user, 'synchronizations', 'admin'));

	// Type definition for the list items
	type Synchronization = Awaited<ReturnType<typeof list>>["data"][number];
	type EmailCampaign = {
		id: string;
		eventSummary: string;
		sentAt: Date;
		recipientCount: number;
		brevoCampaignId: string | null;
		events: Array<{
			recipientEmail: string;
			eventType: string;
			occurredAt: Date;
		}>;
	};

	let expandedCampaigns = $state<Set<string>>(new Set());
	let campaignsData = $state<
		Map<
			string,
			{ campaigns: EmailCampaign[]; hasMore: boolean; loading: boolean }
		>
	>(new Map());

	function formatDate(date: Date | string | null) {
		if (!date) return m.never();
		return new Date(date).toLocaleString();
	}

	function getProviderIcon(providerType: string) {
		if (providerType === "google-calendar") return Calendar;
		if (providerType === "microsoft-calendar") return Calendar;
		if (providerType === "microsoft-contacts") return Users;
		if (providerType === "microsoft-resources") return MapPin;
		if (providerType === "email") return Mail;
		if (providerType === "instagram") return Camera;
		if (providerType === "hilfsangebote-de") return Globe;
		return Calendar;
	}

	function getProviderLabel(providerType: string) {
		if (providerType === "google-calendar") return m.google_calendar();
		if (providerType === "microsoft-calendar") return m.microsoft_calendar();
		if (providerType === "microsoft-contacts") return "Microsoft Contacts";
		if (providerType === "microsoft-resources") return "Microsoft Resources & Rooms";
		if (providerType === "berlin-de-main-calendar")
			return m.berlin_de_main_calendar();
		if (providerType === "berlin-de-mh-calendar")
			return m.berlin_de_mh_calendar();
		if (providerType === "kultur-ring")
			return m.kultur_ring ? m.kultur_ring() : "Kultur Ring";
		if (providerType === "hilfsangebote-de")
			return m.hilfsangebote_de ? m.hilfsangebote_de() : "Hilfsangebote.de";
		if (providerType === "wp-the-events-calendar")
			return m.wp_the_events_calendar();
		if (providerType === "wp-ac-calendar")
			return m.wp_ac_calendar ? m.wp_ac_calendar() : "WP AC Calendar";
		if (providerType === "email") return m.email_brevo();
		if (providerType === "instagram") return "Instagram";
		return providerType;
	}
	function getDirectionLabel(direction: string) {
		if (direction === "pull") return m.pull_only();
		if (direction === "push") return m.push_only();
		if (direction === "bidirectional") return m.bidirectional();
		return direction;
	}

	function getStatusColor(enabled: boolean, lastSyncAt: Date | string | null) {
		if (!enabled) return "text-gray-400";
		if (!lastSyncAt) return "text-yellow-500";
		const hoursSinceSync =
			(Date.now() - new Date(lastSyncAt).getTime()) / (1000 * 60 * 60);
		if (hoursSinceSync > 24) return "text-orange-500";
		return "text-green-500";
	}

	function toggleCampaignsExpansion(syncConfigId: string) {
		if (expandedCampaigns.has(syncConfigId)) {
			expandedCampaigns.delete(syncConfigId);
		} else {
			expandedCampaigns.add(syncConfigId);
			// Load campaigns if not already loaded
			loadCampaigns(syncConfigId);
		}
		expandedCampaigns = new Set(expandedCampaigns);
	}

	async function loadCampaigns(syncConfigId: string, append = false) {
		const currentData = campaignsData.get(syncConfigId) || {
			campaigns: [],
			hasMore: true,
			loading: false,
		};
		if (currentData.loading) return;

		campaignsData.set(syncConfigId, { ...currentData, loading: true });
		campaignsData = new Map(campaignsData);

		try {
			const offset = append ? currentData.campaigns.length : 0;
			const newCampaigns = await getEmailCampaigns({
				configId: syncConfigId,
				limit: 10,
				offset,
			});

			const updatedCampaigns = append
				? [...currentData.campaigns, ...newCampaigns]
				: newCampaigns;
			const hasMore = newCampaigns.length === 10;

			campaignsData.set(syncConfigId, {
				campaigns: updatedCampaigns,
				hasMore,
				loading: false,
			});
		} catch (error) {
			console.error("Failed to load email campaigns:", error);
			campaignsData.set(syncConfigId, { ...currentData, loading: false });
		}

		campaignsData = new Map(campaignsData);
	}

	function getEventIcon(eventType: string) {
		switch (eventType) {
			case "delivered":
				return CircleCheck;
			case "opened":
				return Eye;
			case "click":
			case "clicked":
				return MousePointer;
			case "hardBounce":
			case "softBounce":
			case "bounced":
				return TriangleAlert;
			case "spam":
			case "complained":
				return CircleX;
			case "unsubscribed":
				return UserX;
			default:
				return Mail;
		}
	}

	function getEventColor(eventType: string) {
		switch (eventType) {
			case "delivered":
				return "text-green-600";
			case "opened":
				return "text-blue-600";
			case "click":
			case "clicked":
				return "text-purple-600";
			case "hardBounce":
			case "softBounce":
			case "bounced":
				return "text-red-600";
			case "spam":
			case "complained":
				return "text-orange-600";
			case "unsubscribed":
				return "text-gray-600";
			default:
				return "text-gray-500";
		}
	}

	function formatEventType(eventType: string) {
		switch (eventType) {
			case "delivered":
				return m.delivered();
			case "opened":
				return m.opened();
			case "click":
			case "clicked":
				return m.clicked();
			case "hardBounce":
				return m.hard_bounce();
			case "softBounce":
				return m.soft_bounce();
			case "bounced":
				return m.bounced();
			case "spam":
			case "complained":
				return m.spam_complained();
			case "unsubscribed":
				return m.unsubscribed();
			default:
				return eventType;
		}
	}

	import { page as pageState } from "$app/state";
	import { afterNavigate, goto } from "$app/navigation";
	import {
		FilterMenu,
		ActiveFilterChips,
		type FilterGroup,
		type FilterStateMap,
		initPageFromUrl,
		syncPageToUrl,
		recordActiveItem,
		activeItemAnchor,
		LoadingSection,
		ErrorSection,
	} from "@ac/ui";

	let sortField = $state<"updatedAt" | "createdAt" | "name">("createdAt");
	let sortOrder = $state<"asc" | "desc">("desc");
	let searchQuery = $state("");
	let filterValues = $state<FilterStateMap>({});
	const page = $derived(initPageFromUrl(pageState.url));
	let limit = $state(50);

	function setPage(newPage: number) {
		syncPageToUrl("synchronizations", newPage, pageState.url, goto);
	}

	import { getSynchronizationFilterGroups } from "#lib/filters/index.js";

	const filterGroups = $derived<FilterGroup[]>(getSynchronizationFilterGroups(m));

	function savePrefs(sf: typeof sortField, so: typeof sortOrder, fv: FilterStateMap) {
		setPreference("syncsFilters", JSON.stringify({ sortField: sf, sortOrder: so, filterValues: fv })).catch(console.error);
	}

	onMount(async () => {
		try {
			const savedPrefs = await getPreference("syncsFilters", null);
			if (savedPrefs) {
				const prefs = JSON.parse(savedPrefs as string);
				if (prefs.sortField) sortField = prefs.sortField;
				if (prefs.sortOrder) sortOrder = prefs.sortOrder;
				if (prefs.filterValues) filterValues = prefs.filterValues;
			}
		} catch (e) {
			console.error("Failed to load preferences", e);
		}
	});

	const filterState = $derived({
		page,
		limit,
		search: searchQuery || undefined,
		providerType: (filterValues.providerType?.include?.length || filterValues.providerType?.exclude?.length) ? filterValues.providerType : undefined,
		sortField,
		sortOrder,
	});

	let syncingConfigId = $state<string | null>(null);
	let syncProgress = $state<string | null>(null);

	async function handleBulkSync(configId: string) {
		if (syncingConfigId) return;
		syncingConfigId = configId;
		syncProgress = null;

		try {
			const startRes = await startBulkSync(configId);
			if (startRes.done) {
				toast.success(m.bulk_sync_completed({ pushed: 0, pulled: startRes.pulled || 0 }));
				await syncsQuery.refresh();
				return;
			}

			let done = false;
			let lastResult: any = null;
			while (!done) {
				const batchRes = await processBulkSyncBatch({
					configId,
					operationId: startRes.operationId,
					batchSize: 10
				});
				lastResult = batchRes;
				done = batchRes.done;
				syncProgress = m.bulk_sync_progress({
					current: batchRes.processed,
					total: batchRes.total
				});
			}

			toast.success(m.bulk_sync_completed({
				pushed: lastResult?.pushed ?? 0,
				pulled: startRes.pulled ?? 0
			}));
			await syncsQuery.refresh();
		} catch (e: any) {
			toast.error(m.bulk_sync_failed() + ": " + (e.message || e));
		} finally {
			syncingConfigId = null;
			syncProgress = null;
		}
	}

	let selectedIds = $state<string[]>([]);
	const syncsQuery = $derived(list(filterState));
	const migrationStatusQuery = checkMigrationStatus();
	const migStatus = $derived(migrationStatusQuery.current);
	const syncsRes = $derived(syncsQuery.current);
	const syncItems = $derived(syncsRes?.data ?? []);
	const total = $derived(syncsRes?.total ?? 0);
	const totalPages = $derived(Math.ceil(total / limit));

	afterNavigate(({ from }) => {
		if (from) {
			void syncsQuery.refresh();
			void migrationStatusQuery.refresh();
		}
	});

	async function handleBulkDelete() {
		if (selectedIds.length === 0) return;
		const confirmMsg = m.delete_confirm?.({ item: `${selectedIds.length} ${m.feature_synchronizations_title?.() || 'synchronizations'}` }) || `Delete ${selectedIds.length} synchronizations?`;
		if (!window.confirm(confirmMsg)) return;
		try {
			await removeBulk(selectedIds);
			toast.success(m.delete_successful?.() || 'Deleted successfully');
			selectedIds = [];
			await syncsQuery.refresh();
		} catch (e: any) {
			toast.error(e?.message || m.something_went_wrong?.() || 'Failed to delete');
		}
	}

	async function deleteItem(config: Synchronization) {
		if (!window.confirm(m.delete_confirm({ item: m.feature_synchronizations_title() }))) return;
		try {
			await removeBulk([config.id]);
			toast.success(m.delete_successful());
			selectedIds = selectedIds.filter((id) => id !== config.id);
			await syncsQuery.refresh();
		} catch (error: any) {
			toast.error(error?.message || m.something_went_wrong());
		}
	}
</script>

<svelte:head>
	<title>{m.feature_synchronizations_title()}</title>
</svelte:head>

<div class="container mx-auto px-4 py-8">
	<div class="max-w-5xl mx-auto space-y-6">
		<Breadcrumb feature="synchronizations" />

		<!-- Header -->
		<div
			class="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4 bg-white dark:bg-gray-900 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800"
		>
			<div>
				<h1
					class="text-3xl font-black text-gray-900 dark:text-gray-100 tracking-tight"
				>
					{m.feature_synchronizations_title()}
				</h1>
				<p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
					{m.feature_synchronizations_description ? m.feature_synchronizations_description() : "Manage calendar and email synchronizations"}
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-3 w-full md:w-auto">
				{#if migStatus?.hasLegacyData && isAdmin}
					<Button
						variant="outline"
						onclick={() => (showMigrationDialog = true)}
						class="border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/60 shadow-sm"
					>
						<Database class="w-4 h-4 mr-2 text-amber-600 dark:text-amber-400" />
						Migrate Data
						<span class="ml-2 px-1.5 py-0.5 text-xs font-semibold rounded-full bg-amber-200 text-amber-800 dark:bg-amber-800 dark:text-amber-100">
							{migStatus.totalItems}
						</span>
					</Button>

					{#if showMigrationDialog}
						<MigrationDialog
							bind:open={showMigrationDialog}
							statusData={migStatus}
							oncomplete={async () => {
								await migrationStatusQuery.refresh();
								await syncsQuery.refresh();
							}}
							onclose={() => (showMigrationDialog = false)}
						/>
					{/if}
				{/if}

				{#if isAdmin}
					<Button href="/synchronizations/new" class="w-full md:w-auto shadow-sm">
						<Plus class="w-4 h-4 mr-2" />
						{m.new_item({ item: "Synchronization" })}
					</Button>
				{/if}
			</div>
		</div>

		<!-- Action Bar -->
		<div class="flex flex-col md:flex-row gap-3 mb-6">
			<div class="relative flex-1">
				<Search
					size={16}
					class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
				/>
				<input
					type="text"
					placeholder={m.search_synchronizations()}
					bind:value={searchQuery}
					oninput={() => setPage(1)}
					class="pl-9 w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:bg-white transition-all bg-gray-50/50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-100"
				/>
			</div>
			<div class="flex flex-wrap items-center gap-2 shrink-0">
				<FilterMenu
					groups={filterGroups}
					bind:filters={filterValues}
					buttonLabel={m.filters()}
					onchange={() => setPage(1)}
				/>

				<div
					class="flex items-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl px-1"
				>
					<select
						bind:value={sortField}
						class="text-sm bg-transparent border-none focus:ring-0 py-2 pl-2 pr-6 cursor-pointer text-gray-700 dark:text-gray-300"
					>
						<option value="createdAt">{m.sort_created_date()}</option>
						<option value="updatedAt">{m.sort_last_updated()}</option>
						<option value="name">{m.sort_name()}</option>
					</select>
					<button
						class="p-1.5 text-gray-400 hover:text-primary-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
						onclick={() =>
							(sortOrder = sortOrder === "desc" ? "asc" : "desc")}
						title={sortOrder === "desc" ? m.descending() : m.ascending()}
					>
						<ChevronDown
							size={14}
							class="transition-transform duration-200 {sortOrder ===
							'asc'
								? 'rotate-180'
								: ''}"
						/>
					</button>
				</div>
			</div>
		</div>

		<!-- Active Filter Chips -->
		<ActiveFilterChips
			groups={filterGroups}
			filters={filterValues}
			activeFiltersLabel={m.active_filters()}
			clearAllLabel={m.clear_all_filters()}
			onremove={(groupId: string, optId: string, type: "include" | "exclude") => {
				const current = filterValues[groupId] || { include: [], exclude: [] };
				filterValues = {
					...filterValues,
					[groupId]: {
						include: type === "include" ? current.include.filter((id) => id !== optId) : current.include,
						exclude: type === "exclude" ? current.exclude.filter((id) => id !== optId) : current.exclude,
					},
				};
				setPage(1);
			}}
			onclearall={() => {
				const reset: FilterStateMap = {};
				for (const g of filterGroups) {
					reset[g.id] = { include: [], exclude: [] };
				}
				filterValues = reset;
				setPage(1);
			}}
		/>

		<!-- List -->
		{#if syncsQuery.loading && !syncsRes}
			<LoadingSection message={m.loading ? m.loading() : "Loading synchronizations..."} />
		{:else if syncsQuery.error}
			<ErrorSection headline="Error" message={syncsQuery.error.message || "Failed to load"} href="/synchronizations" />
		{:else}
			<div class="grid grid-cols-1 gap-5">
				{#each syncItems as config (config.id)}
					{@const Icon = getProviderIcon(config.providerType)}
					{@const statusColor = getStatusColor(
						config.enabled,
						config.lastSyncAt,
					)}
					<div
						id="item-{config.id}"
						use:activeItemAnchor={{ feature: "synchronizations", id: config.id }}
						class="bg-white dark:bg-gray-900 rounded-xl shadow-sm border p-5 flex flex-col transition-all {selectedIds.includes(config.id)
							? 'border-blue-500 ring-2 ring-blue-500/20 shadow-md bg-blue-50/10 dark:bg-blue-950/20'
							: 'border-gray-100 dark:border-gray-800 hover:shadow-md'}"
					>
						<div class="flex-1 mb-5">
							<div class="flex items-start justify-between gap-4 mb-2">
								<div class="flex items-start gap-3 flex-1 min-w-0">
									{#if isAdmin}
										<input
											type="checkbox"
											bind:group={selectedIds}
											value={config.id}
											class="h-4.5 w-4.5 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 cursor-pointer mt-1 flex-shrink-0 transition-colors"
											title={selectedIds.includes(config.id) ? "Deselect" : "Select"}
										/>
									{/if}
									<div class="flex-1 min-w-0">
										<h3 class="text-lg font-bold text-gray-900 dark:text-gray-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 leading-snug line-clamp-2 transition-colors">
											<div class="flex items-center gap-2 flex-wrap">
												<a
													href={`/synchronizations/${config.id}`}
													onclick={() => recordActiveItem("synchronizations", config.id)}
													class="hover:underline text-blue-600 flex items-center gap-2"
												>
													<Icon class="h-5 w-5 flex-shrink-0" />
													{#if config.name}
														{config.name}
													{:else}
														{getProviderLabel(config.providerType)}
													{/if}
												</a>
												{#if (config.settings as any)?.isDefault === true || (config.settings as any)?.isDefault === 'true' || (config.settings as any)?.isDefault === 1}
													<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200">
														{m.default_badge ? m.default_badge() : "Default"}
													</span>
												{/if}
											</div>
										</h3>
										<p class="text-sm text-gray-500 break-all mt-1 flex items-center gap-1.5 flex-wrap">
											{#if (config.settings as any)?.mailboxEmail}
												<span class="font-mono text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-gray-700 dark:text-gray-300 break-all">
													{(config.settings as any).mailboxEmail}
												</span>
											{/if}
											<span class="break-all">{config.providerId}</span>
										</p>
									</div>
								</div>
								<div class={statusColor}>
									{#if config.enabled}
										<CircleCheck class="h-5 w-5" />
									{:else}
										<CircleAlert class="h-5 w-5" />
									{/if}
								</div>
							</div>

							<div class="space-y-1 text-sm mt-4">
								<div class="flex gap-2">
									<span class="text-gray-600">{m.direction()}:</span>
									<span class="font-medium">{getDirectionLabel(config.direction)}</span>
								</div>
								<div class="flex gap-2">
									<span class="text-gray-600">{m.status()}:</span>
									<span class={`font-medium ${config.enabled ? "text-green-600" : "text-gray-400"}`}>
										{config.enabled ? m.enabled() : m.disabled()}
									</span>
								</div>
								<div class="flex gap-2">
									<span class="text-gray-600">{m.last_sync()}:</span>
									<span class="font-medium">{formatDate(config.lastSyncAt)}</span>
								</div>
							</div>

							{#if config.providerType === "email"}
								<div class="mt-4 border-t pt-4">
									<button
										class="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-gray-900"
										onclick={() => toggleCampaignsExpansion(config.id)}
									>
										{#if expandedCampaigns.has(config.id)}
											<ChevronDown class="h-4 w-4" />
										{:else}
											<ChevronRight class="h-4 w-4" />
										{/if}
										{m.campaigns()}
									</button>

									{#if expandedCampaigns.has(config.id)}
										{@const campaignData = campaignsData.get(config.id)}
										<div class="mt-3 space-y-3">
											{#if campaignData?.campaigns.length === 0 && !campaignData.loading}
												<p class="text-sm text-gray-500">{m.no_campaigns_sent()}</p>
											{:else}
												{#each campaignData?.campaigns || [] as campaign (campaign.id || campaign.eventSummary)}
													<div class="border rounded-lg p-3 bg-gray-50">
														<div class="flex items-center justify-between mb-2">
															<h4 class="font-medium text-sm">{campaign.eventSummary}</h4>
															<span class="text-xs text-gray-500">
																{new Date(campaign.sentAt).toLocaleDateString()}
																{new Date(campaign.sentAt).toLocaleTimeString()}
															</span>
														</div>
														<div class="space-y-1">
															{#each campaign.events as event (`${event.recipientEmail}-${event.occurredAt}`)}
																{@const EventIcon = getEventIcon(event.eventType)}
																<div class="flex items-center gap-2 text-xs flex-wrap">
																	<EventIcon class={`h-3 w-3 shrink-0 ${getEventColor(event.eventType)}`} />
																	<span class="text-gray-600 break-all">{event.recipientEmail}</span>
																	<span class={`font-medium shrink-0 ${getEventColor(event.eventType)}`}>
																		{formatEventType(event.eventType)}
																	</span>
																	<span class="text-gray-400 text-[11px] sm:ml-auto shrink-0">{new Date(event.occurredAt).toLocaleString()}</span>
																</div>
															{/each}
														</div>
													</div>
												{/each}

												{#if campaignData?.loading}
													<div class="text-center py-2">
														<div class="inline-block animate-spin rounded-full h-4 w-4 border-b-2 border-gray-900"></div>
													</div>
												{:else if campaignData?.hasMore}
													<div class="text-center pt-2">
														<Button
															variant="outline"
															size="sm"
															onclick={() => loadCampaigns(config.id, true)}
														>
															{m.load_more_items({ items: m.campaigns() })}
														</Button>
													</div>
												{/if}
											{/if}
										</div>
									{/if}
								</div>
							{/if}
						</div>

						<div class="pt-4 mt-auto border-t border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 w-full">
							<div class="w-full sm:w-auto">
								<WebhookToggleButton
									configId={config.id}
									providerType={config.providerType}
									direction={config.direction}
									disabled={!isAdmin}
								/>
							</div>
							
							{#if isAdmin}
								<div class="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-start sm:justify-end">
									<AsyncButton
										variant="outline"
										size="sm"
										class="flex-1 sm:flex-initial"
										loading={syncingConfigId === config.id}
										loadingLabel={syncProgress || m.bulk_syncing()}
										disabled={!config.enabled || (syncingConfigId !== null && syncingConfigId !== config.id)}
										onclick={() => handleBulkSync(config.id)}
									>
										<RefreshCw class="w-4 h-4 mr-2 {syncingConfigId === config.id ? 'animate-spin' : ''}" />
										{m.bulk_sync()}
									</AsyncButton>
									<Button
										href={`/synchronizations/${config.id}`}
										onclick={() => recordActiveItem("synchronizations", config.id)}
										variant="outline"
										size="sm"
										class="flex-1 sm:flex-initial"
									>
										<Pencil class="w-4 h-4 mr-2" /> {m.edit()}
									</Button>
									<button
										class="flex-1 sm:flex-initial inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 border border-input bg-background hover:bg-red-50 hover:text-red-600 h-9 px-3 text-red-500 cursor-pointer"
										onclick={() => deleteItem(config)}
									>
										<Trash2 class="w-4 h-4 mr-2" /> {m.delete()}
									</button>
								</div>
							{/if}
						</div>
						<div class="text-[11px] text-gray-400 dark:text-gray-500 text-right px-1 mt-2 break-all">
							{m.updated_on({
								date: new Date(config.updatedAt).toLocaleString([], {
									year: "numeric",
									month: "2-digit",
									day: "2-digit",
									hour: "2-digit",
									minute: "2-digit",
								}),
							})}
							{#if config.user}
								| <a
									href="/users/{config.user.id}"
									class="hover:underline hover:text-gray-900 dark:hover:text-gray-100 transition-colors"
									>{config.user.name ||
										config.user.email ||
										"User"}</a
								>
							{/if}
						</div>
					</div>
				{:else}
					<div
						class="text-center py-12 bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800"
					>
						<Calendar
							class="w-12 h-12 text-gray-300 dark:text-gray-700 mx-auto mb-3"
						/>
						<h3
							class="text-lg font-medium text-gray-900 dark:text-gray-100"
						>
							{m.no_items({ items: m.feature_synchronizations_title() })}
						</h3>
						<p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
							Try adjusting your search or filters.
						</p>
					</div>
				{/each}
			</div>

			<!-- Pagination -->
			{#if total > limit}
				<div
					class="flex flex-col sm:flex-row items-center justify-between gap-4 mt-8 pt-6 border-t border-gray-100 dark:border-gray-800"
				>
					<div class="flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400">
						<span>Showing {(page - 1) * limit + 1} to {Math.min(page * limit, total)} of {total}</span>
						<div class="flex items-center gap-1 opacity-60 hover:opacity-100 transition-opacity">
							<select
								bind:value={limit}
								onchange={() => setPage(1)}
								class="text-xs bg-transparent border-gray-200 dark:border-gray-700 rounded-md py-1 pl-2 pr-6 text-gray-500 cursor-pointer focus:ring-0"
							>
								<option value={10}>{m.items_per_page({ count: 10 })}</option>
								<option value={20}>{m.items_per_page({ count: 20 })}</option>
								<option value={50}>{m.items_per_page({ count: 50 })}</option>
								<option value={100}>{m.items_per_page({ count: 100 })}</option>
							</select>
						</div>
					</div>
					<div class="flex items-center gap-1 sm:gap-2">
						<Button
							variant="outline"
							size="icon"
							disabled={page === 1}
							onclick={() => setPage(1)}
							class="h-9 w-9 border-gray-200 dark:border-gray-700 opacity-60 hover:opacity-100 hidden sm:flex shrink-0"
							title="First page"
						>
							<ChevronsLeft size={16} />
						</Button>
						<Button
							variant="outline"
							size="sm"
							disabled={page === 1}
							onclick={() => page > 1 && setPage(page - 1)}
							class="h-9 px-3 border-gray-200 dark:border-gray-700 shrink-0"
						>
							<ArrowLeft size={16} class="mr-1.5 hidden sm:block" />
							Previous
						</Button>
						<div
							class="flex items-center gap-1 px-1 sm:px-2 font-medium text-sm text-gray-700 dark:text-gray-300"
						>
							<select
								value={page}
								onchange={(e) => setPage(Number(e.currentTarget.value))}
								class="text-sm bg-transparent border-none font-medium p-0 focus:ring-0 text-center cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 rounded px-1 min-w-[2.5rem]"
							>
								{#each Array(totalPages) as _, i (i)}
									<option value={i + 1}>{i + 1}</option>
								{/each}
							</select>
							<span class="text-gray-400">/ {totalPages}</span>
						</div>
						<Button
							variant="outline"
							size="sm"
							disabled={page === totalPages}
							onclick={() => page < totalPages && setPage(page + 1)}
							class="h-9 px-3 border-gray-200 dark:border-gray-700 shrink-0"
						>
							Next
							<ArrowRight size={16} class="ml-1.5 hidden sm:block" />
						</Button>
						<Button
							variant="outline"
							size="icon"
							disabled={page === totalPages}
							onclick={() => setPage(totalPages)}
							class="h-9 w-9 border-gray-200 dark:border-gray-700 opacity-60 hover:opacity-100 hidden sm:flex shrink-0"
							title="Last page"
						>
							<ChevronsRight size={16} />
						</Button>
					</div>
				</div>
			{/if}
		{/if}
	</div>

	{#if isAdmin}
		<BulkActionToolbar
			{selectedIds}
			totalCount={syncItems.length}
			onSelectAll={() => (selectedIds = syncItems.map((c: any) => c.id))}
			onDeselectAll={() => (selectedIds = [])}
			onDelete={handleBulkDelete}
			deleteLabel={m.delete ? m.delete() : "Delete"}
			selectAllLabel={m.select_all ? m.select_all() : `Select All (${syncItems.length})`}
			deselectAllLabel={m.deselect_all ? m.deselect_all() : "Deselect All"}
		/>
	{/if}
</div>
