import { expect, test } from "@playwright/test";
import { login, restoreSqliteSnapshot, selectOption } from "../util-test";

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const TODAY = Math.floor(Date.now() / DAY) * DAY;

const day = (extra) => ({ uptime: 1, checks: 720, failed: 0, ping: 45, downMs: 0, outages: [], ...extra });

/**
 * @param {number} from Minutes after the start of today, negative for yesterday
 * @param {number} length Minutes the outage lasted
 * @returns {object} Outage as the server sends it
 */
const outage = (from, length) => ({ from: TODAY + from * MINUTE, to: TODAY + (from + length) * MINUTE });

// Oldest first: 80 days without checks, 7 good days, failed checks, five outages, and one that is still open
const DAILY = [
    ...new Array(80).fill(null),
    ...new Array(7).fill(day()),
    day({ uptime: 0.9958, failed: 3 }),
    day({
        uptime: 0.9853,
        failed: 11,
        ping: null,
        downMs: 72 * MINUTE,
        outages: [outage(-1440 + 615, 12), outage(-800, 5), outage(-700, 5), outage(-600, 5), outage(-10, 55)],
    }),
    day({
        uptime: 0.9,
        failed: 72,
        downMs: 45 * MINUTE,
        outages: [outage(-10, 55), { from: TODAY + 60 * MINUTE, to: null }],
    }),
];

/**
 * @param {number} daysAgo Days before today
 * @returns {string} The UTC day as the tooltip shows it, e.g. "Dec 30, 2026"
 */
function dayText(daysAgo) {
    return new Date(TODAY - daysAgo * DAY).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
    });
}

/**
 * @param {Locator} locator Element
 * @returns {Promise<number>} Horizontal centre of the element
 */
async function centerX(locator) {
    const box = await locator.boundingBox();
    return box.x + box.width / 2;
}

test.describe("Status page daily bars", () => {
    test.use({ hasTouch: true, timezoneId: "UTC" });

    let bars;
    let bar;
    let active;
    let tooltip;

    test.beforeEach(async ({ page }) => {
        test.setTimeout(60000);
        await restoreSqliteSnapshot(page);

        bars = page.getByRole("slider", { name: /^Uptime over the last 90 days/ });
        bar = page.locator(".ui-days__bar");
        active = page.locator(".ui-days__bar--active");
        tooltip = page.locator(".tooltip-wrapper");

        await page.route("**/api/status-page/heartbeat/*", async (route) => {
            const response = await route.fetch();
            const json = await response.json();
            for (const id of Object.keys(json.dailyStats)) {
                json.dailyStats[id] = DAILY;
            }
            await route.fulfill({ response, json });
        });

        await page.goto("./add");
        await login(page);
        await expect(page.getByTestId("monitor-type-other")).toBeVisible();
        await selectOption(page, "monitor-type-select", "http");
        await page.getByTestId("friendly-name-input").fill("Daily bars");
        await page.getByTestId("url-input").fill("https://www.example.com");
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");

        await page.goto("./add-status-page");
        await page.getByTestId("name-input").fill("Daily");
        await page.getByTestId("slug-input").fill("daily");
        await page.getByTestId("submit-button").click();
        await page.waitForURL("/status/daily?edit");
        await page.getByTestId("add-group-button").click();
        await page.getByTestId("monitor-select").click();
        await page.getByRole("option", { name: "Daily bars" }).click();
        await page.getByTestId("save-button").click();
        await expect(page.getByTestId("edit-sidebar")).toHaveCount(0);

        await page.goto("./status/daily");
        await expect(bar).toHaveCount(90);
    });

    test("the mouse shows the day under it", async ({ page }) => {
        const today = await bar.last().boundingBox();
        const y = today.y + today.height / 2;

        await page.mouse.move(today.x + today.width / 2, y);
        await expect(tooltip).toContainText(dayText(0));
        await expect(tooltip).toContainText("90%");
        await expect(tooltip).toContainText("Outage, down 45 min");
        await expect(tooltip).toContainText(`${dayText(1).split(",")[0]}, 23:50 to ${dayText(0).split(",")[0]}, 00:45`);
        await expect(tooltip).toContainText("01:00 to now");
        await expect(tooltip).toContainText("Average response 45 ms");
        await expect(active).toHaveCount(1);
        await expect(active).toHaveClass(/ui-days__bar--down/);

        // The tooltip leaves the bars visible
        const tip = await tooltip.boundingBox();
        expect(tip.y + tip.height <= today.y || tip.y >= today.y + today.height).toBe(true);

        // A gap belongs to one of the two bars beside it
        await page.mouse.move(today.x - 1, y);
        await expect(active).toHaveCount(1);
        await expect(tooltip).toBeVisible();

        // At most three outages are listed, and a day without a response time does not show one
        await page.mouse.move(await centerX(bar.nth(88)), y);
        await expect(tooltip).toContainText("10:15 to 10:27");
        await expect(tooltip).toContainText("and 2 more");
        await expect(tooltip).not.toContainText("Average response");

        // Failed checks alone are not an outage and never red
        await page.mouse.move(await centerX(bar.nth(87)), y);
        await expect(tooltip).toContainText("Brief errors, no outage");
        await expect(tooltip).toContainText("3 of 720 checks failed");
        await expect(active).toHaveClass(/ui-days__bar--pending/);

        await page.mouse.move(await centerX(bar.nth(85)), y);
        await expect(tooltip).toContainText("Operational");
        await expect(tooltip).toContainText("Average response 45 ms");
        await expect(tooltip).not.toContainText("checks failed");

        await page.mouse.move(5, 5);
        await expect(tooltip).toHaveCount(0);
        await expect(active).toHaveCount(0);

        // Right to left, today is the leftmost bar and the tooltip still points at it
        await page.evaluate(() => (localStorage.locale = "ar-SY"));
        await page.reload();
        await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
        await expect(bar).toHaveCount(90);
        const x = await centerX(bar.last());
        await page.mouse.move(x, y);
        await expect(tooltip).toContainText("90%");
        expect(Math.abs((await centerX(page.locator(".tooltip-arrow"))) - x)).toBeLessThan(3);
    });

    test("the arrow keys move from day to day", async ({ page }) => {
        // Only focus that came from the keyboard opens the tooltip
        await page.keyboard.press("Tab");
        await bars.focus();
        await expect(tooltip).toContainText(dayText(0));

        await page.keyboard.press("ArrowRight");
        await expect(tooltip).toContainText(dayText(0));
        await page.keyboard.press("ArrowLeft");
        await expect(tooltip).toContainText(dayText(1));
        await page.keyboard.press("ArrowLeft");
        await expect(bars).toHaveAttribute(
            "aria-valuetext",
            `${dayText(2)}: 99.58%, Brief errors, no outage, 3 of 720 checks failed, Average response 45 ms`
        );

        await page.keyboard.press("Home");
        await expect(tooltip).toContainText(dayText(89));
        await expect(tooltip).toContainText("No data");

        await page.keyboard.press("Escape");
        await expect(tooltip).toHaveCount(0);
        await page.keyboard.press("End");
        await expect(tooltip).toContainText(dayText(0));

        await bars.blur();
        await expect(tooltip).toHaveCount(0);
    });

    test("a tap keeps the day open until a tap elsewhere", async ({ page }) => {
        const card = page.locator(".ui-pgl__monitor-list");
        for (const width of [1024, 768, 375]) {
            await page.setViewportSize({ width, height: 812 });
            const cardBox = await card.boundingBox();
            const lastBox = await bar.last().boundingBox();
            expect(lastBox.x + lastBox.width, `today at ${width}px`).toBeLessThan(cardBox.x + cardBox.width);
        }

        await bars.scrollIntoViewIfNeeded();
        const today = await bar.last().boundingBox();

        await page.touchscreen.tap(today.x + today.width / 2, today.y + today.height / 2);
        await expect(tooltip).toContainText(dayText(0));
        await expect(tooltip).toContainText("90%");

        // It stays inside the screen and its arrow still points at the bar
        const tip = await tooltip.boundingBox();
        expect(tip.x).toBeGreaterThanOrEqual(0);
        expect(tip.y).toBeGreaterThanOrEqual(0);
        expect(tip.x + tip.width).toBeLessThanOrEqual(375);
        const arrow = await centerX(page.locator(".tooltip-arrow"));
        expect(Math.abs(arrow - (await centerX(bar.last())))).toBeLessThan(3);

        // The first 45 bars are hidden on a phone, so the keyboard stops at the first visible one
        await page.keyboard.press("Home");
        await expect(tooltip).toContainText(dayText(44));

        await page.touchscreen.tap(20, 20);
        await expect(tooltip).toHaveCount(0);
    });
});
