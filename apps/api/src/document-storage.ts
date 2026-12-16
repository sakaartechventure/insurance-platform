import {
  CreateBucketCommand,
  GetBucketPolicyCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import {
  Inject,
  Injectable,
  Module,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { Environment } from "@insurance/config";
import { documentUploadLimit } from "@insurance/contracts";
import { ENVIRONMENT } from "./infrastructure";

export function localFoundation(env: Environment) {
  const url = new URL(env.DATABASE_URL);
  return (
    env.NODE_ENV !== "production" &&
    env.PROVIDER_ENVIRONMENT === "MOCK" &&
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
    ["/insurance_dev", "/insurance_test"].includes(url.pathname)
  );
}

export function syntheticFoundationOrganization(code?: string) {
  return /^h3-[a-f0-9]{8}$/.test(code ?? "");
}

@Injectable()
export class DocumentStorage implements OnModuleDestroy {
  private readonly client?: S3Client;
  private readonly bucket: string;
  private readonly endpoint: string;

  constructor(@Inject(ENVIRONMENT) private readonly env: Environment) {
    this.bucket = env.S3_DOCUMENT_BUCKET ?? "insurance-foundation-dev";
    this.endpoint = env.S3_ENDPOINT ?? new URL(env.S3_HEALTH_URL).origin;
    const { hostname } = new URL(this.endpoint);
    if (
      localFoundation(env) &&
      ["localhost", "127.0.0.1"].includes(hostname) &&
      env.S3_ACCESS_KEY &&
      env.S3_SECRET_KEY
    ) {
      this.client = new S3Client({
        endpoint: this.endpoint,
        region: env.S3_REGION,
        credentials: {
          accessKeyId: env.S3_ACCESS_KEY,
          secretAccessKey: env.S3_SECRET_KEY,
        },
        forcePathStyle: true,
        maxAttempts: 1,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
    }
  }

  private configured() {
    if (!this.client)
      throw new ServiceUnavailableException(
        "Private document storage is unavailable",
      );
    return this.client;
  }

  onModuleDestroy() {
    this.client?.destroy();
  }

  async ready() {
    if (!localFoundation(this.env)) return true;
    const client = this.configured();
    const options = { abortSignal: AbortSignal.timeout(2000) };
    await client.send(new HeadBucketCommand({ Bucket: this.bucket }), options);
    try {
      await client.send(
        new GetBucketPolicyCommand({ Bucket: this.bucket }),
        options,
      );
      return false;
    } catch (error) {
      if (
        !(error instanceof S3ServiceException) ||
        error.name !== "NoSuchBucketPolicy"
      )
        return false;
    }
    const response = await fetch(`${this.endpoint}/${this.bucket}`, {
      method: "HEAD",
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    return response.status === 403;
  }

  async provision() {
    const client = this.configured();
    const options = { abortSignal: AbortSignal.timeout(5000) };
    try {
      await client.send(
        new HeadBucketCommand({ Bucket: this.bucket }),
        options,
      );
    } catch (error) {
      if (
        !(error instanceof S3ServiceException) ||
        error.$metadata.httpStatusCode !== 404
      )
        throw error;
      await client.send(
        new CreateBucketCommand({ Bucket: this.bucket }),
        options,
      );
    }
    if (!(await this.ready())) throw new Error("Bucket privacy check failed");
  }

  async put(key: string, bytes: Buffer) {
    try {
      await this.configured().send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentType: "application/octet-stream",
          IfNoneMatch: "*",
        }),
        { abortSignal: AbortSignal.timeout(3000) },
      );
    } catch {
      throw new ServiceUnavailableException(
        "Upload could not be confirmed. Its recovery record was preserved.",
      );
    }
  }

  async get(
    key: string,
    expectedSize: number,
  ): Promise<
    | { outcome: "found"; bytes: Buffer }
    | { outcome: "absent" | "size-mismatch" }
  > {
    try {
      const result = await this.configured().send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
        { abortSignal: AbortSignal.timeout(3000) },
      );
      if (!result.Body || !("destroy" in result.Body))
        throw new Error("Object stream unavailable");
      const stream = result.Body;
      const parts: Buffer[] = [];
      let size = 0;
      try {
        if (
          result.ContentLength !== expectedSize ||
          expectedSize > documentUploadLimit
        )
          return { outcome: "size-mismatch" };
        for await (const chunk of stream) {
          const bytes = Buffer.from(chunk);
          size += bytes.length;
          if (size > expectedSize) return { outcome: "size-mismatch" };
          parts.push(bytes);
        }
        return size === expectedSize
          ? { outcome: "found", bytes: Buffer.concat(parts, size) }
          : { outcome: "size-mismatch" };
      } finally {
        stream.destroy();
      }
    } catch (error) {
      if (error instanceof S3ServiceException && error.name === "NoSuchKey")
        return { outcome: "absent" };
      throw new ServiceUnavailableException(
        "Private object could not be verified",
      );
    }
  }
}

@Module({ providers: [DocumentStorage], exports: [DocumentStorage] })
export class DocumentStorageModule {}
