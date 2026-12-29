<template>
    <transition name="slide-fade" appear>
        <div class="ui-phones">
            <PageHeader :title="$t('Mobile app')" />

            <AppCard>
                <div class="ui-phones__get">
                    <div class="ui-phones__get-text">
                        <div class="ui-phones__get-title">
                            <h2 class="ui-phones__title">{{ $t("mobileAppGetTitle") }}</h2>
                            <AppBadge v-if="version">{{ $t("mobileAppLatest", { version }) }}</AppBadge>
                        </div>
                        <p class="ui-phones__help">{{ $t("mobileAppGetHelp") }}</p>
                        <div class="ui-phones__get-actions">
                            <AppButton :href="apkUrl">
                                <template #icon><font-awesome-icon icon="arrow-alt-circle-down" /></template>
                                {{ $t("mobileAppDownload") }}
                            </AppButton>
                            <a :href="releaseUrl" target="_blank" rel="noopener">{{ $t("mobileAppRelease") }}</a>
                        </div>
                        <p class="ui-phones__help">{{ $t("mobileAppNoIphone") }}</p>
                    </div>
                    <figure v-if="!$root.isMobile" class="ui-phones__scan">
                        <vue-qrcode
                            class="ui-phones__qr"
                            :value="apkUrl"
                            :alt="$t('mobileAppQr')"
                            type="image/png"
                            :margin="2"
                            :width="288"
                            :color="{ dark: '#000000ff', light: '#ffffffff' }"
                        />
                        <figcaption>{{ $t("mobileAppQrCaption") }}</figcaption>
                    </figure>
                </div>
            </AppCard>

            <section>
                <h2 class="ui-phones__title">{{ $t("mobileAppPhonesTitle") }}</h2>
                <p class="ui-phones__help">{{ $t("mobileAppPhonesHelp") }}</p>

                <Skeleton v-if="!devices && !loadError" height="8rem" />
                <p v-else-if="loadError" class="ui-phones__error" role="alert">
                    {{ loadError }}
                    <AppButton size="sm" variant="secondary" @click="load">{{ $t("Try again") }}</AppButton>
                </p>
                <EmptyState
                    v-else-if="devices.length === 0"
                    icon="mobile-alt"
                    :title="$t('mobileAppNoPhones')"
                    :description="$t('mobileAppNoPhonesHelp')"
                />
                <ul v-else class="ui-phones__list">
                    <li v-for="device in devices" :key="device.id">
                        <div class="ui-phones__device">
                            <strong>
                                {{ device.device_name }}
                                <AppBadge v-if="device.capabilities.criticalAlerts" variant="accent">
                                    {{ $t("mobileAppCriticalAllowed") }}
                                </AppBadge>
                            </strong>
                            <span>{{ details(device) }}</span>
                        </div>
                        <div v-for="[label, time] in times(device)" :key="label" class="ui-phones__time">
                            <span>{{ label }}</span>
                            <span v-if="time" :title="$root.datetime(time)">{{ $root.toDayjs(time).fromNow() }}</span>
                            <span v-else>{{ $t("Never") }}</span>
                        </div>
                        <AppButton
                            size="sm"
                            variant="danger"
                            :aria-label="$t('mobileAppRemoveNamed', { name: device.device_name })"
                            @click="askRemove(device)"
                        >
                            {{ $t("Remove") }}
                        </AppButton>
                    </li>
                </ul>
            </section>

            <Confirm
                ref="confirmRemove"
                btn-style="btn-danger"
                :yes-text="$t('Remove')"
                :no-text="$t('Cancel')"
                @yes="remove"
            >
                {{ $t("mobileAppRemovePhoneMsg", { name: removing?.device_name }) }}
            </Confirm>
        </div>
    </transition>
</template>

<script>
import VueQrcode from "vue-qrcode";
import Confirm from "../components/Confirm.vue";
import { APK_URL, RELEASE_URL } from "../util-app";

export default {
    name: "Phones",
    components: { Confirm, VueQrcode },
    data() {
        return {
            apkUrl: APK_URL,
            releaseUrl: RELEASE_URL,
            version: null,
            devices: null,
            loadError: "",
            removing: null,
        };
    },
    mounted() {
        this.load();
        // The link works without the version, so a failed check only leaves the version out
        this.$root.getSocket().emit("getMobileAppRelease", (res) => {
            this.version = res.ok ? res.version : null;
        });
    },
    methods: {
        /**
         * Load the signed-in phones. The server gives admins the whole team, everyone else their own.
         * @returns {void}
         */
        load() {
            this.loadError = "";
            this.$root.getSocket().emit("getMobileDevices", (res) => {
                if (res.ok) {
                    this.devices = res.devices;
                } else {
                    this.loadError = res.msg;
                }
            });
        },

        /**
         * @param {object} device Phone
         * @returns {string} Who uses it, its system and the app version, leaving out what is unknown
         */
        details(device) {
            const system = device.platform === "ios" ? "iOS" : "Android";
            return [
                this.$root.isAdmin && device.person,
                device.os_version ? `${system} ${device.os_version}` : system,
                device.app_version && this.$t("mobileAppVersion", { version: device.app_version }),
            ].filter(Boolean).join(", ");
        },

        /**
         * @param {object} device Phone
         * @returns {Array<[string, ?string]>} Labels with their time
         */
        times(device) {
            return [
                [ this.$t("mobileAppLastSeen"), device.last_seen_at ],
                [ this.$t("mobileAppLastPush"), device.last_push_ok_at ],
            ];
        },

        /**
         * Ask before removing a phone
         * @param {object} device Phone
         * @returns {void}
         */
        askRemove(device) {
            this.removing = device;
            this.$refs.confirmRemove.show();
        },

        /**
         * Remove the chosen phone and reload the list
         * @returns {void}
         */
        remove() {
            this.$root.getSocket().emit("removeMobileDevice", this.removing.id, (res) => {
                if (res.ok) {
                    this.$root.toastSuccess(this.$t("successDeleted"));
                } else {
                    this.$root.toastError(res.msg);
                }
                this.load();
            });
        },
    },
};
</script>

<style scoped>
.ui-phones {
    display: grid;
    gap: var(--space-5);
    max-width: 60rem;
}

.ui-phones > * {
    min-width: 0;
}

.ui-phones :deep(.ui-page-header) {
    margin-bottom: 0;
}

.ui-phones__get {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-5);
}

.ui-phones__get-text {
    min-width: 0;
}

.ui-phones__get-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-3);
}

.ui-phones__get-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3) var(--space-4);
    margin: var(--space-4) 0;
    font-size: var(--text-size-body);
}

.ui-phones__get-actions > a:last-child {
    color: var(--text-secondary);
    text-decoration: underline;
}

.ui-phones__scan {
    flex-shrink: 0;
    width: 9rem;
    margin: 0;
    font-size: var(--text-size-caption);
    line-height: 1.4;
    text-align: center;
    color: var(--text-secondary);
}

.ui-phones__scan figcaption {
    margin-top: var(--space-2);
    text-wrap: balance;
}

.ui-phones__qr {
    width: 9rem;
    height: 9rem;
    border-radius: var(--radius-control);
}

.ui-phones__title {
    margin: 0;
    font-size: var(--text-size-section);
    font-weight: 600;
    color: var(--text-primary);
}

.ui-phones__help {
    max-width: 65ch;
    margin: var(--space-1) 0 0;
    font-size: var(--text-size-body);
    text-wrap: pretty;
    color: var(--text-secondary);
}

.ui-phones__error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
    margin: var(--space-3) 0 0;
    color: var(--color-down);
}

.ui-phones section > :deep(.ui-skeleton) {
    margin-top: var(--space-3);
}

.ui-phones__list {
    margin: var(--space-3) 0 0;
    padding: 0 var(--space-4);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-panel);
    background-color: var(--surface-raised);
    list-style: none;
}

.ui-phones__list li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3) var(--space-5);
    padding: var(--space-3) 0;
}

.ui-phones__list li + li {
    border-top: 1px solid var(--border-subtle);
}

.ui-phones__device,
.ui-phones__time {
    display: grid;
    min-width: 0;
    font-size: var(--text-size-body);
    overflow-wrap: anywhere;
}

.ui-phones__device {
    flex: 1 1 100%;
}

.ui-phones__device strong {
    font-weight: 500;
    color: var(--text-primary);
}

.ui-phones__device > span,
.ui-phones__time > span:first-child {
    font-size: var(--text-size-body-sm);
    color: var(--text-secondary);
}

@media (min-width: 768px) {
    .ui-phones__list {
        display: grid;
        grid-template-columns: 1fr auto auto auto;
        column-gap: var(--space-5);
    }

    .ui-phones__list li {
        display: grid;
        grid-template-columns: subgrid;
        grid-column: 1 / -1;
    }
}
</style>
