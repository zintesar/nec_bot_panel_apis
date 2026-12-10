import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { Kafka, Producer, ProducerRecord } from 'kafkajs';
import { decrypt } from '@helpers/cipher';

//publish meesaage / write message in a topic..
@Injectable()
export class ProducerService implements OnModuleInit, OnApplicationShutdown {
  private producer: Producer | null = null;

  private isEnabled(): boolean {
    return (process.env.KAFKA_ENABLED ?? 'true').trim().toLowerCase() === 'true';
  }

  private getProducer(): Producer {
    if (!this.producer) {
      const isPlain = process.env.IS_CRD_PLAIN == 'true';
      const brokers = isPlain
        ? process.env.KAFKA_BROKERS
        : decrypt(process.env.KAFKA_BROKERS);
      const kafka = new Kafka({ brokers: [brokers] });
      this.producer = kafka.producer();
    }
    return this.producer;
  }

  async onApplicationShutdown() {
    if (this.producer) {
      await this.producer.disconnect();
    }
  }

  async onModuleInit() {
    if (!this.isEnabled()) {
      console.info('Kafka Producer is disabled (KAFKA_ENABLED=false).');
      return;
    }
    await this.getProducer().connect();
  }

  async produce(record: ProducerRecord) {
    if (!this.isEnabled()) {
      return;
    }
    await this.getProducer().send(record);
  }
}
