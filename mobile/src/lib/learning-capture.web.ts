// Browser capture is controlled by the operating system, not JavaScript.
// Preserve the existing authorized web reader rather than call an unavailable
// native API. The native implementation remains fail-closed on Android/iOS.
// Never describe this browser result as actual screenshot protection.
export function useLearningCapture(_kind:"learning-document"|"tutorial-player", active:boolean):"ready"|"pending" {
 return active ? "ready" : "pending";
}
