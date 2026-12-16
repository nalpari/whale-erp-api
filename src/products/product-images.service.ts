import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ProductImageFileType } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId } from '../base-info/base-info-caller';
import { PrismaService } from '../prisma/prisma.service';
import {
  type OptionalStorage,
  requireStorage,
  STORAGE,
} from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { assertUpload } from '../storage/upload-check';
import { imageFileName } from '../stores/store-management.service';
import type {
  ProductImageDto,
  ProductImageResponseDto,
  UpdateProductResponseDto,
} from './dto/product.response.dto';
import { productWrite } from './product-parts';

/** 목록 이미지 용량 — DB CHECK 와 같다. */
export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const PRODUCT_NOT_FOUND = '상품을 찾을 수 없습니다';

export const IMAGE_SELECT = {
  productImageFileId: true,
  fileName: true,
  fileType: true,
  sizeBytes: true,
  storageKey: true,
} as const;
interface ImageRow extends Omit<ProductImageDto, 'url'> {
  storageKey: string;
}
export interface ProductImageUpload {
  buffer: Buffer;
  size: number;
  originalname: string;
}

/**
 * 목록 이미지(상품마다 한 장). 바꾸거나 빼면 옛 행은 지움 표시로 남고 파일도 남긴다 — 점포 이미지와 같다. 상품을 지울 때만
 * 파일까지 지운다(deleteFiles).
 */
@Injectable()
export class ProductImagesService {
  private readonly logger = new Logger(ProductImagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: OptionalStorage,
  ) {}

  /** 저장소에 먼저 올리고 행을 넣는다. 행을 넣지 못하면 올린 파일을 지운다. */
  async put(
    callerId: number,
    bp: TargetBpContext,
    productId: number,
    file: ProductImageUpload | undefined,
  ): Promise<ProductImageResponseDto> {
    if (!file) throw new BadRequestException('이미지 파일을 골라 주세요.');
    const fileType = assertUpload(
      file,
      Object.values(ProductImageFileType),
      PRODUCT_IMAGE_MAX_BYTES,
    );
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    if (!(await this.prisma.product.count({ where: { productId, bpCodeId } })))
      throw new NotFoundException(PRODUCT_NOT_FOUND);
    const storage = requireStorage(this.storage);
    const storageKey = StorageService.newKey('products', productId, fileType);
    await this.upload(storage, storageKey, file.buffer, fileType);
    try {
      const { created, updatedAt } = await this.replace(
        callerId,
        bpCodeId,
        productId,
        {
          fileName: imageFileName(file.originalname, fileType),
          fileType,
          sizeBytes: file.size,
          storageKey,
        },
      );
      const image = await this.imageOf(created);
      return { image, updatedAt };
    } catch (error) {
      await this.deleteUnreferenced(storageKey);
      throw error;
    }
  }

  /** 이미지가 없으면 아무것도 바꾸지 않는다. */
  async remove(
    callerId: number,
    bp: TargetBpContext,
    productId: number,
  ): Promise<UpdateProductResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return productWrite(this.prisma, bpCodeId, async (tx) => {
      const product = await tx.product.findFirst({
        where: { productId, bpCodeId },
        select: { updatedAt: true },
      });
      if (!product) throw new NotFoundException(PRODUCT_NOT_FOUND);
      const { count } = await tx.productImageFile.updateMany({
        where: { productId, isDeleted: false },
        data: { isDeleted: true },
      });
      if (!count) return product;
      return tx.product.update({
        where: { productId },
        data: { updatedBy: callerId },
        select: { updatedAt: true },
      });
    });
  }

  async imageOf(row: ImageRow): Promise<ProductImageDto> {
    const { storageKey, ...image } = row;
    const [url] = await this.sign([storageKey], (storage, key) =>
      storage.downloadUrl(key, row.fileName),
    );
    return { ...image, url };
  }

  /** 목록 한 쪽의 썸네일 주소 — 이미지가 없는 줄은 null. */
  thumbnailUrls(keys: (string | undefined)[]): Promise<(string | null)[]> {
    return this.sign(keys, (storage, key) => storage.thumbnailUrl(key));
  }

  /** 지운 상품의 파일. 행은 이미 없으므로 실패해도 요청은 성공이고, 남은 키만 기록한다. */
  async deleteFiles(keys: string[]): Promise<void> {
    if (!keys.length) return;
    const storage = this.storage;
    for (const key of keys)
      try {
        await requireStorage(storage).delete(key);
      } catch (error) {
        this.logger.error(
          `지운 상품의 이미지 파일을 지우지 못했다(남은 파일) key=${key}`,
          stackOf(error),
        );
      }
  }

  private replace(
    callerId: number,
    bpCodeId: number,
    productId: number,
    file: Omit<ImageRow, 'productImageFileId'>,
  ) {
    return productWrite(this.prisma, bpCodeId, async (tx) => {
      // 올리는 사이 상품이 지워졌으면 404
      const { count } = await tx.product.updateMany({
        where: { productId, bpCodeId },
        data: { updatedBy: callerId },
      });
      if (!count) throw new NotFoundException(PRODUCT_NOT_FOUND);
      await tx.productImageFile.updateMany({
        where: { productId, isDeleted: false },
        data: { isDeleted: true },
      });
      const created = await tx.productImageFile.create({
        data: { ...file, productId, createdBy: callerId },
        select: IMAGE_SELECT,
      });
      const { updatedAt } = await tx.product.findUniqueOrThrow({
        where: { productId },
        select: { updatedAt: true },
      });
      return { created, updatedAt };
    });
  }

  private async upload(
    storage: StorageService,
    key: string,
    buffer: Buffer,
    kind: ProductImageFileType,
  ): Promise<void> {
    try {
      await storage.put(key, buffer, kind, { thumbnail: true });
    } catch (error) {
      // 깨진 이미지 · 화소 초과는 고쳐 올리면 되는 400 이다 — 장애로 바꾸지 않는다.
      if (error instanceof HttpException) throw error;
      this.logger.error(`상품 이미지 올리기 실패 key=${key}`, stackOf(error));
      throw new ServiceUnavailableException(
        '이미지를 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
      );
    }
  }

  /** COMMIT 뒤에 연결이 끊기면 행은 남았는데 오류가 올 수 있다 — 행이 가리키는 파일은 지우지 않는다. */
  private async deleteUnreferenced(storageKey: string): Promise<void> {
    try {
      const where = { storageKey };
      if (!(await this.prisma.productImageFile.count({ where })))
        await requireStorage(this.storage).delete(storageKey);
    } catch (error) {
      this.logger.error(
        `저장하지 못한 상품 이미지 파일을 지우지 못했다(남은 파일) key=${storageKey}`,
        stackOf(error),
      );
    }
  }

  /** 서명이 실패해도 조회는 막지 않는다 — null 로 두고 몇 건인지와 첫 원인을 한 줄로 남긴다. */
  private async sign(
    keys: (string | undefined)[],
    urlOf: (storage: StorageService, key: string) => Promise<string | null>,
  ): Promise<(string | null)[]> {
    const storage = this.storage;
    if (!storage) return keys.map(() => null);
    const failures: unknown[] = [];
    const urls = await Promise.all(
      keys.map(async (key) => {
        if (!key) return null;
        try {
          return await urlOf(storage, key);
        } catch (error) {
          failures.push(error);
          return null;
        }
      }),
    );
    if (failures.length)
      this.logger.warn(
        `상품 이미지 서명 주소를 만들지 못했다 ${failures.length}건`,
        stackOf(failures[0]),
      );
    return urls;
  }
}

function stackOf(error: unknown): string {
  return error instanceof Error
    ? (error.stack ?? error.message)
    : String(error);
}
