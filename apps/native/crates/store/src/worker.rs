use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::thread::JoinHandle;

use crate::project::{Batch, Written};
use crate::store::Store;

type Job = Box<dyn FnOnce(&mut Store) + Send>;

pub struct Worker {
    jobs: Option<Sender<Job>>,
    thread: Option<JoinHandle<()>>,
}

#[derive(Debug)]
pub struct Pending<R>(Receiver<R>);

impl Worker {
    pub fn spawn(mut store: Store) -> Self {
        let (jobs, queue) = mpsc::channel::<Job>();
        let thread = std::thread::Builder::new()
            .name("mappd-store".to_owned())
            .spawn(move || {
                for job in queue {
                    job(&mut store);
                }
            })
            .expect("the store thread starts");
        Self {
            jobs: Some(jobs),
            thread: Some(thread),
        }
    }

    pub fn run<R: Send + 'static>(
        &self,
        job: impl FnOnce(&mut Store) -> R + Send + 'static,
    ) -> Pending<R> {
        let (reply, result) = mpsc::channel();
        let job: Job = Box::new(move |store| {
            let _ = reply.send(job(store));
        });
        self.jobs
            .as_ref()
            .expect("the worker is running")
            .send(job)
            .expect("the store thread is alive");
        Pending(result)
    }

    pub fn write(&self, batch: Batch) -> Pending<Written> {
        self.run(move |store| store.write(batch))
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        drop(self.jobs.take());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl<R> Pending<R> {
    pub fn try_take(&self) -> Option<R> {
        match self.0.try_recv() {
            Ok(result) => Some(result),
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => panic!("the store thread stopped"),
        }
    }

    pub fn wait(self) -> R {
        self.0.recv().expect("the store thread stopped")
    }
}
