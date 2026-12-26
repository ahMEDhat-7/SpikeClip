import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

type Catalogue = { [key: string]: string | Catalogue };

function flattenKeys(input: Catalogue, prefix = ""): string[] {
  return Object.entries(input).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") return [path];
    return flattenKeys(value, path);
  });
}

function values(input: Catalogue, prefix = ""): Array<[string, string]> {
  return Object.entries(input).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") return [[path, value] as [string, string]];
    return values(value, path);
  });
}

function placeholders(message: string): string[] {
  return Array.from(message.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (match) => match[1]).sort();
}

describe("i18n catalogue key parity (§6.10)", () => {
  it("has identical key sets in en and ar", () => {
    expect(flattenKeys(ar as Catalogue).sort()).toEqual(flattenKeys(en as Catalogue).sort());
  });

  it("has no empty messages", () => {
    for (const [path, value] of [...values(en as Catalogue), ...values(ar as Catalogue)]) {
      expect({ path, nonEmpty: value.trim().length > 0 }).toEqual({ path, nonEmpty: true });
    }
  });

  it("uses the same ICU placeholders in both locales", () => {
    const enValues = new Map(values(en as Catalogue));
    for (const [path, arValue] of values(ar as Catalogue)) {
      const enValue = enValues.get(path);
      expect({ path, placeholders: placeholders(arValue) }).toEqual({
        path,
        placeholders: placeholders(enValue ?? ""),
      });
    }
  });

  it("covers the shared chrome namespaces", () => {
    for (const catalogue of [en, ar]) {
      for (const namespace of ["common", "footer", "meta", "nav"]) {
        expect(catalogue).toHaveProperty(namespace);
      }
    }
  });
});
