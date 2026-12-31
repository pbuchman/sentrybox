/* global document, requestAnimationFrame, getComputedStyle, performance */
import assert from "node:assert/strict";

// Sample the live effects in the same rendering turn as activation. Looking
// them up from Node after a Playwright click can miss a 100 ms transition.
async function measure(control, phase, mobile, reduced, interrupt = false) {
  const opening = phase === "panel";
  const navigation = phase === "navigation";
  const result = await control.evaluate(
    async (element, { opening, navigation, mobile, interrupt }) => {
      const frame = () => new Promise(requestAnimationFrame);
      const positions = (selector, offset = 0) =>
        [...document.querySelectorAll(selector)].map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y - offset, width, height];
        });
      // Fractional translations may change the last digits of a DOMRect.
      const stable = (previous, current) =>
        previous.length === current.length &&
        previous.every((rect, i) =>
          rect.every((value, j) => Math.abs(value - current[i][j]) < 0.1),
        );
      const rows = () =>
        positions(
          navigation ? ".sb-nav button" : ".sb-list-main, [data-issue-row]",
        );
      const controls = () => {
        // Only the entire Android sheet travels, never individual hit targets.
        const offset =
          mobile && opening
            ? document.querySelector("dialog[open]").getBoundingClientRect().top
            : 0;
        return positions(
          "dialog[open] button, dialog[open] .filter-group label",
          offset,
        );
      };
      element.focus({ preventScroll: true });
      const before = rows();
      let targets = opening || navigation ? null : controls();
      element.click();
      await frame();
      const target = opening
        ? document.querySelector("dialog[open]")
        : navigation
          ? element.querySelector(".sb-tab-icon")
          : mobile
            ? element
            : element.closest("label");
      const effects = target.getAnimations();
      if (interrupt) {
        for (const effect of effects) effect.pause();
        await Promise.all(effects.map((effect) => effect.ready));
        if (mobile && !opening && !navigation && effects.length) {
          // Sample the painted corner near the peak of the spring. An
          // oversized pill can otherwise clamp to a square for most frames.
          for (const effect of effects)
            effect.currentTime = effect.effect.getTiming().duration * 0.64;
          const radius = parseFloat(
            getComputedStyle(target).borderTopLeftRadius,
          );
          if (!(radius > 0 && radius < target.offsetHeight / 2))
            throw new Error("Clipped selection corner " + radius);
        }
      }
      const timings = effects.map(({ effect }) => {
        const { duration, delay, iterations, easing } = effect.getTiming();
        const [first] = effect.getKeyframes();
        return {
          duration,
          delay,
          iterations,
          easing: easing === "linear" ? first.easing : easing,
          properties: Object.keys(first),
        };
      });
      const style = getComputedStyle(target);
      const property = (name) =>
        style.getPropertyValue("--motion-" + name).trim();
      const duration = property(
        opening ? "panel-duration" : "selection-duration",
      );
      const ease = property("spatial-ease");
      const start = performance.now();
      for (;;) {
        if (!stable(before, rows()))
          throw new Error("Issue rows or navigation targets moved");
        if (!navigation) {
          targets ??= controls();
          if (!stable(targets, controls()))
            throw new Error("Filter controls moved");
        }
        if (!effects.some((animation) => animation.playState === "running"))
          break;
        if (performance.now() - start > 2000)
          throw new Error("Motion did not settle");
        await frame();
      }
      return { duration, ease, timings, count: before.length };
    },
    { opening, navigation, mobile, interrupt },
  );
  const [property, milliseconds] = {
    navigation: ["transform", 260],
    panel: mobile ? ["transform", 350] : ["opacity", 200],
    selection: mobile ? ["borderTopLeftRadius", 260] : ["backgroundColor", 100],
  }[phase];
  const expected = reduced ? 0 : milliseconds;
  assert.ok(result.count, phase + " missing geometry targets");
  assert.equal(result.duration, expected + "ms", phase + " duration role");
  if (reduced) {
    assert.deepEqual(result.timings, [], phase + " moved with reduced motion");
    return;
  }
  const active = result.timings.find(({ properties }) =>
    properties.includes(property),
  );
  assert.ok(
    active,
    phase + " missing " + property + " " + JSON.stringify(result.timings),
  );
  assert.equal(active.duration, expected, phase + " effective duration");
  assert.equal(active.delay, 0);
  assert.equal(active.iterations, 1);
  assert.equal(active.easing, result.ease, phase + " easing");
}

export async function motion({ page, mobile, origin, button, reducedMotion }) {
  const reduced = reducedMotion === "reduce";
  await page.goto(
    origin + (mobile ? "/test/mobile-ux/?scenario=V21-list" : "/"),
  );
  if (mobile) {
    const issues = button(page, "Issues");
    await issues.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await measure(issues, "navigation", mobile, reduced);
    await page.getByRole("button", { name: /#319/ }).waitFor();
  } else {
    await page.getByRole("link", { name: /intexuraos#41/ }).waitFor();
  }
  await page.evaluate(() => document.fonts.ready);
  const filters = page.getByRole("button", { name: /^Filters\b/ });
  const panel = page.getByRole("dialog", { name: "Filters" });
  const choice = mobile
    ? button(panel, "prod")
    : panel.getByRole("checkbox", { name: /^production / });
  const selected = () =>
    choice.evaluate((el) => el.matches(':checked, [aria-pressed="true"]'));
  const applied = mobile
    ? page.getByText(/^environment: prod$/i)
    : page.getByRole("button", { name: /^Remove environment production/i });

  async function closed() {
    await panel.waitFor({ state: "hidden" });
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.ok(
      await filters.evaluate((el) => el.matches(":focus")),
      "Filters lost focus",
    );
  }
  await measure(filters, "panel", mobile, reduced);
  assert.equal(await panel.count(), 1);
  assert.equal(await selected(), false);
  await measure(choice, "selection", mobile, reduced);
  assert.equal(await selected(), true);
  await button(panel, mobile ? "Close" : "Close filters").click();
  await closed();

  // Pause only the interruption pass. Escape must work even when neither
  // effect can complete, independently of how quickly the test host runs.
  await measure(filters, "panel", mobile, reduced, true);
  assert.equal(await selected(), false);
  await measure(choice, "selection", mobile, reduced, true);
  assert.equal(await selected(), true);
  await page.keyboard.press("Escape");
  await closed();
  assert.equal(await applied.count(), 0);

  await filters.click();
  assert.equal(await selected(), false);
  await choice.click();
  await button(panel, mobile ? "Apply filters" : "Show issues").click();
  await applied.waitFor();
  await filters.click();
  assert.equal(await selected(), true);
  await page.keyboard.press("Escape");
  await closed();
  assert.equal(await applied.count(), 1);
  if (mobile) {
    // This confirmation is rendered in a body portal outside the shell.
    await page.goto(origin + "/test/mobile-ux/?scenario=V21-history");
    await button(page, "Issues").click();
    await page.getByRole("button", { name: /#319/ }).click();
    const assign = button(page, "Assign to Dot");
    await assign.click();
    const dialog = page.getByRole("dialog", { name: /#319 to Dot by email/ });
    const cancel = button(dialog, "No");
    await cancel.waitFor();
    assert.deepEqual(
      await cancel.evaluate((el) => [
        getComputedStyle(el.closest("dialog")).animationDuration,
        getComputedStyle(el)
          .getPropertyValue("--motion-selection-duration")
          .trim(),
      ]),
      reduced ? ["0s", "0ms"] : ["0.35s", "260ms"],
    );
    await cancel.click();
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await assign.evaluate((el) => el.matches(":focus")));
  }
}
