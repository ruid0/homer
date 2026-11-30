import { runLabelCommand } from "./labelCommand";

// Labels the open tasks that have no kind, with the model HOMER is set up to use. Run once, by hand (see the README).
process.exitCode = await runLabelCommand(process.env, console.log);
