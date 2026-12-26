import { applyDecorators, Header, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';
import { xlsxMaxFileSize } from './workbook-upload.js';

export function UploadWorkbook() {
  return applyDecorators(
    UseInterceptors(
      FileInterceptor('file', {
        limits: { fileSize: xlsxMaxFileSize + 1, files: 1, fields: 0 },
      }),
    ),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } },
      },
    }),
    ApiBadRequestResponse({
      description: 'File Excel atau template tidak valid.',
    }),
    ApiPayloadTooLargeResponse({
      description: 'File atau isi workbook melampaui batas ukuran.',
    }),
    Header('Cache-Control', 'private, no-store'),
  );
}
