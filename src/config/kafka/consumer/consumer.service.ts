import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import {
  Consumer,
  ConsumerRunConfig,
  ConsumerSubscribeTopic,
  Kafka,
} from 'kafkajs';
import { decrypt } from '@helpers/cipher';

//read message from a topic..
@Injectable()
export class ConsumerService implements OnApplicationShutdown {
  private kafka: Kafka | null = null;
  private readonly consumers: Consumer[] = [];

  private isEnabled(): boolean {
    return (process.env.KAFKA_ENABLED ?? 'true').trim().toLowerCase() === 'true';
  }

  private getKafka(): Kafka {
    if (!this.kafka) {
      const isPlain = process.env.IS_CRD_PLAIN == 'true';
      const brokers = isPlain
        ? process.env.KAFKA_BROKERS
        : decrypt(process.env.KAFKA_BROKERS);
      this.kafka = new Kafka({ brokers: [brokers] });
    }
    return this.kafka;
  }

  async onApplicationShutdown() {
    for (const consumer of this.consumers) {
      await consumer.disconnect();
    }
  }

  async consume(
    groupId: string,
    topic: ConsumerSubscribeTopic,
    config: ConsumerRunConfig,
  ) {
    if (!this.isEnabled()) {
      console.info('Kafka Consumer is disabled (KAFKA_ENABLED=false).');
      return;
    }
    const consumer: Consumer = this.getKafka().consumer({ groupId });
    await consumer.connect().catch((e) => console.error(e));
    await consumer.subscribe(topic);
    await consumer.run(config);
    this.consumers.push(consumer);
  }
}
