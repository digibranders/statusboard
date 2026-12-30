<template>
    <div class="ui-days">
        <div
            ref="bars"
            class="ui-days__bars"
            :class="{ 'ui-days__bars--active': activeDay }"
            role="slider"
            tabindex="0"
            :aria-label="summary"
            aria-valuemin="0"
            :aria-valuemax="lastIndex"
            :aria-valuenow="activeIndex ?? lastIndex"
            :aria-valuetext="valueText"
            @pointerdown="onPointer"
            @pointermove="onPointer"
            @pointerleave="onPointerLeave"
            @pointercancel="hide"
            @keydown="onKeydown"
            @focus="onFocus"
            @blur="hide"
        >
            <span
                v-for="(day, index) in days"
                :key="index"
                class="ui-days__bar"
                :class="[`ui-days__bar--${tone(day)}`, { 'ui-days__bar--active': index === activeIndex }]"
            />
        </div>
        <div class="ui-days__scale">
            <span>{{ $t("dailyBarsStart", { days: days.length }) }}</span>
            <span class="ui-tabular">{{ percent }}</span>
            <span>{{ $t("Today") }}</span>
        </div>
        <Tooltip v-bind="tooltip" :content="activeDay">
            <template #default="{ content: day }">
                <div class="ui-days__tip">
                    <div class="ui-days__tip-row ui-days__tip-row--head">
                        <span class="ui-days__tip-quiet">{{ day.date }}</span>
                        <span class="ui-tabular">{{ day.uptime }}</span>
                    </div>
                    <div class="ui-days__tip-row">
                        <span class="ui-days__tip-dot" :class="`ui-days__bar--${day.tone}`" />
                        <span>{{ day.status }}</span>
                    </div>
                    <div v-for="(line, index) in day.details" :key="index" class="ui-days__tip-quiet ui-tabular">
                        {{ line }}
                    </div>
                </div>
            </template>
        </Tooltip>
    </div>
</template>

<script>
import dayjs from "dayjs";
import { shortDuration } from "../util-duration.js";
import Tooltip from "./Tooltip.vue";

const STATUS = {
    up: "dailyBarsUp",
    pending: "dailyBarsErrors",
    down: "dailyBarsOutage",
    none: "dailyBarsNoData",
};

const MAX_OUTAGES = 3;

/** Room the tooltip needs above the bars with every line in use, and to each side of its centre, in pixels */
const TOOLTIP_HEIGHT = 180;
const TOOLTIP_REACH = 125;

export default {
    components: { Tooltip },
    props: {
        /** One entry per UTC day as server/status-pages/daily.js sends it, oldest first. Null is a day without checks. */
        days: {
            type: Array,
            required: true,
        },
    },
    data() {
        return {
            activeIndex: null,
            tooltip: {},
        };
    },
    computed: {
        lastIndex() {
            return this.days.length - 1;
        },
        activeDay() {
            return this.activeIndex === null ? null : this.describe(this.activeIndex);
        },
        valueText() {
            const day = this.activeDay ?? this.describe(this.lastIndex);
            return `${day.date}: ${[day.uptime, day.status, ...day.details].filter(Boolean).join(", ")}`;
        },
        percent() {
            const known = this.days.filter((day) => day !== null);
            return known.length > 0 ? this.format(known.reduce((sum, day) => sum + day.uptime, 0) / known.length) : "";
        },
        summary() {
            return this.$t("dailyBarsSummary", {
                days: this.days.length,
                uptime: this.percent || this.$t("dailyBarsNoData"),
            });
        },
    },
    mounted() {
        window.addEventListener("scroll", this.placeTooltip, true);
        window.addEventListener("resize", this.hide);
        document.addEventListener("pointerdown", this.onPressOutside);
    },
    unmounted() {
        window.removeEventListener("scroll", this.placeTooltip, true);
        window.removeEventListener("resize", this.hide);
        document.removeEventListener("pointerdown", this.onPressOutside);
    },
    methods: {
        show(index) {
            this.activeIndex = index;
            this.placeTooltip();
        },
        hide() {
            this.activeIndex = null;
        },
        placeTooltip() {
            if (this.activeIndex === null) {
                return;
            }
            const bar = this.$refs.bars.children[this.activeIndex].getBoundingClientRect();
            const bars = this.$refs.bars.getBoundingClientRect();
            const center = bar.left + bar.width / 2;
            const x = Math.max(TOOLTIP_REACH, Math.min(center, document.documentElement.clientWidth - TOOLTIP_REACH));
            // Above first, where a finger does not cover it
            const above = bars.top > TOOLTIP_HEIGHT;
            this.tooltip = {
                x,
                y: above ? bars.top - 10 : bars.bottom + 10,
                position: above ? "above" : "below",
                arrowOffset: center - x,
            };
        },
        // The nearest visible bar, so a gap counts as the bar beside it
        onPointer(event) {
            let nearest = null;
            let shortest = Infinity;
            [...this.$refs.bars.children].forEach((bar, index) => {
                const { left, width } = bar.getBoundingClientRect();
                const distance = Math.abs(event.clientX - left - width / 2);
                if (width > 0 && distance < shortest) {
                    nearest = index;
                    shortest = distance;
                }
            });
            if (nearest !== this.activeIndex) {
                this.show(nearest);
            }
        },
        // A finger "leaves" as soon as it lifts. The tooltip of a tap stays until a press elsewhere.
        onPointerLeave(event) {
            if (event.pointerType !== "touch") {
                this.hide();
            }
        },
        onPressOutside(event) {
            if (!this.$refs.bars.contains(event.target)) {
                this.hide();
            }
        },
        onFocus(event) {
            if (event.target.matches(":focus-visible")) {
                this.show(this.lastIndex);
            }
        },
        onKeydown(event) {
            if (event.key === "Escape") {
                this.hide();
                return;
            }
            const first = [...this.$refs.bars.children].findIndex((bar) => bar.offsetWidth > 0);
            const current = this.activeIndex ?? this.lastIndex;
            const right = getComputedStyle(this.$refs.bars).direction === "rtl" ? -1 : 1;
            const target = {
                ArrowLeft: current - right,
                ArrowRight: current + right,
                Home: first,
                End: this.lastIndex,
            }[event.key];
            if (target !== undefined) {
                event.preventDefault();
                this.show(Math.max(first, Math.min(target, this.lastIndex)));
            }
        },
        // Red is only for a recorded outage. A failed check that passed on the next try is amber.
        tone(day) {
            if (day === null) {
                return "none";
            }
            if (day.outages.length > 0) {
                return "down";
            }
            return day.failed > 0 ? "pending" : "up";
        },
        describe(index) {
            const day = this.days[index];
            const date = dayjs
                .utc()
                .startOf("day")
                .subtract(this.lastIndex - index, "day");
            const tone = this.tone(day);
            const details = [];
            if (day) {
                for (const outage of day.outages.slice(0, MAX_OUTAGES)) {
                    details.push(this.span(outage, date.format("YYYY-MM-DD")));
                }
                if (day.outages.length > MAX_OUTAGES) {
                    details.push(this.$t("dailyBarsMore", { count: day.outages.length - MAX_OUTAGES }));
                }
                if (tone === "pending") {
                    details.push(this.$t("dailyBarsFailed", { failed: day.failed, checks: day.checks }));
                }
                if (day.ping !== null) {
                    details.push(this.$t("dailyBarsPing", { ms: day.ping }));
                }
            }
            return {
                tone,
                date: this.dateText(date, "UTC", { year: "numeric" }),
                uptime: day ? this.format(day.uptime) : "",
                status: this.$t(STATUS[tone], { time: shortDuration(day?.downMs) }),
                details,
            };
        },
        // Times are in the visitor's zone and the bars are UTC days, so a time on another date also names that date
        span({ from, to }, barDate) {
            const dateOf = (at) => this.$root.datetimeFormat(at, "YYYY-MM-DD");
            const text = (at, expected) => {
                const time = this.$root.datetimeFormat(at, "HH:mm");
                return dateOf(at) === expected ? time : `${this.dateText(at, this.$root.timezone)}, ${time}`;
            };
            return this.$t("dailyBarsSpan", {
                from: text(from, barDate),
                to: to === null ? this.$t("now") : text(to, dateOf(from)),
            });
        },
        dateText(at, timeZone, extra = {}) {
            return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone, ...extra });
        },
        // Rounded down, so a day with an outage never reads 100 %
        format(ratio) {
            return `${Math.floor(ratio * 10000) / 100}%`;
        },
    },
};
</script>

<style scoped>
.ui-days__bars {
    display: flex;
    gap: 2px;
    height: 1.75rem;
    border-radius: 2px;

    /* A sideways drag moves from day to day, an up or down drag still scrolls the page */
    touch-action: pan-y;
}

.ui-days__bars:focus-visible {
    outline: 2px solid var(--color-accent-500);
    outline-offset: 4px;
}

.ui-days__bar {
    flex: 1 1 0;
    min-width: 1px;
    border-radius: 2px;
    background-color: var(--border-strong);
    transition: opacity var(--duration-fast) var(--ease-out);
}

.ui-days__bars--active .ui-days__bar:not(.ui-days__bar--active) {
    opacity: 0.4;
}

.ui-days__bar--active {
    transform: scale(1.5, 1.15);
}

.ui-days__bar--none {
    background-color: var(--border-strong);
}

.ui-days__bar--up {
    background-color: var(--color-up);
}

.ui-days__bar--pending {
    background-color: var(--color-pending);
}

.ui-days__bar--down {
    background-color: var(--color-down);
}

.ui-days__scale {
    display: flex;
    justify-content: space-between;
    margin-top: var(--space-1);
    font-size: var(--text-size-caption);
    color: var(--text-tertiary);
}

/* One width for every day, so the tooltip does not change size along the bars */
.ui-days__tip {
    width: 13rem;
    font-size: var(--text-size-body-sm);
    text-align: start;
    color: var(--text-primary);
}

.ui-days__tip-quiet {
    font-size: var(--text-size-caption);
    color: var(--text-secondary);
}

.ui-days__tip-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
}

.ui-days__tip-row--head {
    justify-content: space-between;
}

.ui-days__tip-dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
}

/* Ninety bars do not fit a phone: show the last 45 there */
@media (max-width: 550px) {
    .ui-days__bar:nth-last-child(n + 46) {
        display: none;
    }
}
</style>
