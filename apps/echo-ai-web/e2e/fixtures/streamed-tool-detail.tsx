import { createRoot } from "react-dom/client";
import {
  ProcessStepDetail,
  readableToolOutput,
} from "@/components/workspace/messages/process-step-detail";
import "@/styles/globals.css";

const root = createRoot(document.getElementById("root")!);
Object.assign(window, {
  ready: true,
  renderPartial(value: string) {
    root.render(<ProcessStepDetail text={readableToolOutput(value)} />);
  },
});
