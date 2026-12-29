import { expect, it } from "vitest";
import { hashtags } from "@/lib/normalize";

it("takes tags from a note, not order numbers or links", () => expect(hashtags("#urgent order #42 https://a.example/#top Expo #Food-Expo")).toEqual(["urgent", "Food-Expo"]));
