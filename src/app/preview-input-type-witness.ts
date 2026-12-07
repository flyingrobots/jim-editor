import { TITLE_SCENE_PREVIEW_INPUT, type TitleScenePreviewInput } from "./title-scene-preview-input.js";

// Compile-time witness for #516. `tsc` checks this file: the first line fails
// to compile if the input type widens to `symbol`, the second if a catalog
// entry stops being a member of the input type.
// @ts-expect-error a fresh symbol is not a preview input
export const REJECTED_PREVIEW_INPUT: TitleScenePreviewInput = Symbol();
export const ACCEPTED_PREVIEW_INPUT: TitleScenePreviewInput = TITLE_SCENE_PREVIEW_INPUT.TimeForward;
