import { PRODUCT_ICON_PATTERN } from '../../products/dto/create-product.dto';
import { POS_ICON_INDEX } from '../../assistant/icons/pos-icon-index';
import { demoContent, demoLocaleFor } from './demo-event-content';
import { DEMO_KITCHEN_PRODUCTS } from './demo-order-plan';

describe('demo event content', () => {
  const posIcons = new Set(POS_ICON_INDEX.icons.map((i) => i.id));

  it.each(['de', 'en'] as const)(
    '%s: every product belongs to a known category and has a valid icon',
    (locale) => {
      const content = demoContent(locale);
      const categories = new Set(content.categories.map((c) => c.key));
      expect(content.products.length).toBeGreaterThanOrEqual(15);
      for (const product of content.products) {
        expect(categories.has(product.category)).toBe(true);
        expect(product.price).toBeGreaterThan(0);
        expect(product.name.length).toBeGreaterThanOrEqual(2);
        // Jedes Produkt hat ein Bild (Kasse, Verwaltung und Shop).
        expect(product.icon).toMatch(/^pos-icon:/);
        expect(product.icon).toMatch(PRODUCT_ICON_PATTERN);
        expect(posIcons.has(product.icon!.replace('pos-icon:', ''))).toBe(true);
        for (const group of product.options ?? []) {
          expect(group.options.length).toBeGreaterThan(0);
        }
      }
      for (const category of content.categories) {
        expect(category.color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(category.icon).toMatch(/^oe:[a-z-]+$/);
      }
    },
  );

  it('offers the same products, prices and option structure in German and English', () => {
    const de = demoContent('de');
    const en = demoContent('en');
    expect(
      en.products.map((p) => [p.key, p.price, p.taxRate, p.pfand]),
    ).toEqual(de.products.map((p) => [p.key, p.price, p.taxRate, p.pfand]));
    expect(
      en.products.map((p) => (p.options ?? []).map((g) => g.options.length)),
    ).toEqual(
      de.products.map((p) => (p.options ?? []).map((g) => g.options.length)),
    );
    expect(en.eventName).not.toBe(de.eventName);
    expect(de.eventName).toBe('Sommerfest Musterverein');
  });

  it('routes exactly the food category to the kitchen', () => {
    const content = demoContent('de');
    const kitchen = new Set(
      content.categories.filter((c) => c.kitchen).map((c) => c.key),
    );
    const kitchenProducts = content.products
      .filter((p) => kitchen.has(p.category))
      .map((p) => p.key);
    expect(new Set(kitchenProducts)).toEqual(new Set(DEMO_KITCHEN_PRODUCTS));
  });

  it('puts deposit on drinks only', () => {
    for (const product of demoContent('de').products) {
      expect(product.pfand).toBe(
        product.category === 'drinks' || product.category === 'beer',
      );
    }
  });

  it('picks the language from the organization, then the user, else German', () => {
    expect(demoLocaleFor('en', 'de')).toBe('en');
    expect(demoLocaleFor('en-US', undefined)).toBe('en');
    expect(demoLocaleFor('de-DE', 'en')).toBe('de');
    expect(demoLocaleFor(undefined, 'en')).toBe('en');
    expect(demoLocaleFor('', '')).toBe('de');
    expect(demoLocaleFor('fr', undefined)).toBe('de');
    expect(demoLocaleFor(null, null)).toBe('de');
  });
});
