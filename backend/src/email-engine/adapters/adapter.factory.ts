import { Injectable } from '@nestjs/common';
import { EmailSourceType } from '../../entities/enums';
import { EmailSourceAdapter } from './source-adapter.interface';
import { EmlDirectoryAdapter } from './eml-directory.adapter';

@Injectable()
export class EmailAdapterFactory {
  constructor(private readonly emlDirectory: EmlDirectoryAdapter) {}

  resolve(type: EmailSourceType): EmailSourceAdapter {
    if (type === EmailSourceType.EML_DIRECTORY) {
      return this.emlDirectory;
    }

    throw new Error(`Source adapter not implemented yet for type: ${type}`);
  }
}
