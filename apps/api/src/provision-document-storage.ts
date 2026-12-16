import "reflect-metadata";
import { readEnvironment } from "@insurance/config";
import { DocumentStorage } from "./document-storage";

const storage = new DocumentStorage(readEnvironment());
void storage
  .provision()
  .then(
    () => console.log("Private synthetic document bucket verified"),
    () => {
      console.error(
        "Private document bucket provisioning or privacy verification failed",
      );
      process.exitCode = 1;
    },
  )
  .finally(() => storage.onModuleDestroy());
